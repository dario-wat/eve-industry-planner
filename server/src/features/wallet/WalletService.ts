import {
  TradeFeeType,
  TransactionsPageRes,
  WalletTransactionsRes,
} from '@internal/shared';
import { col, fn, literal, Op, WhereOptions } from 'sequelize';
import ActorContext from '../../core/actor_context/ActorContext';
import { Service } from 'typedi';
import EveSdeData from '../../core/sde/EveSdeData';
import { genQueryFlatPerCharacter } from '../../lib/eveUtil';
import StationService from '../../core/query/StationService';
import {
  BROKER_FEE_TYPES,
  brokerFeeRates,
  monthKey,
  salesTaxes,
  TRADE_FEE_TYPES,
} from './transactionFees';
import { fifoSaleCosts } from './costBasis';
import { WalletJournalEntry } from './WalletJournalEntry';
import { WalletTransaction } from './WalletTransaction';

/** ESI timestamps, e.g. 2026-11-28T05:56:15Z. Both ends optional; `to` is exclusive. */
export type DateRange = { from: string | null; to: string | null };

@Service()
export default class WalletService {

  constructor(
    private readonly sdeData: EveSdeData,
    private readonly stationService: StationService,
  ) { }

  /** Wallet transactions for one item. */
  public async genWalletTransactionsForPage(
    actorContext: ActorContext,
    typeId: number | null = null,
  ): Promise<WalletTransactionsRes> {
    return (await this.genTransactions(
      actorContext,
      typeId === null ? {} : { type_id: typeId },
    )).map(([_characterId, transaction]) => transaction);
  }

  public async genTransactionsPage(
    actorContext: ActorContext,
    range: DateRange,
  ): Promise<TransactionsPageRes> {
    const characterIds = (await actorContext.genLoggedInLinkedCharacters())
      .map(character => character.characterId);
    if (characterIds.length === 0) {
      return { transactions: [], fees: [] };
    }
    const dateWhere = dateRangeWhere(range);
    const [transactions, journal, feesByMonth, tradedByMonth] = await Promise.all([
      this.genTransactions(actorContext, dateWhere),
      WalletJournalEntry.findAll({
        where: { ...dateWhere, characterId: characterIds, ref_type: TRADE_FEE_TYPES },
      }),
      genMonthlyBrokerFees(characterIds),
      genMonthlyTraded(characterIds),
    ]);
    const brokerFee = brokerFeeRates(feesByMonth, tradedByMonth);

    const fees = journal.map(entry => ({
      characterId: entry.characterId,
      date: entry.date,
      type: entry.ref_type as TradeFeeType,
      amount: -entry.amount,
    }));
    const feeTrades = transactions.map(([characterId, t]) => ({
      characterId,
      date: t.date,
      isBuy: t.isBuy,
      value: t.quantity * t.unitPrice,
    }));
    const taxes = salesTaxes(feeTrades, fees.filter(fee => fee.type === 'transaction_tax'));
    const brokerFees = feeTrades.map(brokerFee);
    const saleCosts = fifoSaleCosts(transactions.map(([_, t], i) => ({
      transactionId: t.transactionId,
      typeId: t.typeId,
      date: t.date,
      isBuy: t.isBuy,
      quantity: t.quantity,
      unitPrice: t.unitPrice,
      brokerFee: brokerFees[i],
    })));

    return {
      transactions: transactions.map(([_characterId, t], i) => {
        const salesTax = taxes[i];
        const tradeBrokerFee = brokerFees[i];
        const cost = saleCosts.get(t.transactionId);
        const profit = cost === undefined || cost.quantity === 0
          ? null
          : cost.quantity / t.quantity * (feeTrades[i].value - salesTax - tradeBrokerFee)
            - cost.cost;
        return {
          ...t,
          salesTax,
          brokerFee: tradeBrokerFee,
          profit,
          matchedQuantity: cost?.quantity ?? 0,
          matchedCost: cost?.cost ?? 0,
        };
      }),
      fees: fees.map(({ date, type, amount }) => ({ date, type, amount })),
    };
  }

  private async genTransactions(
    actorContext: ActorContext,
    where: WhereOptions,
  ): Promise<[number, WalletTransactionsRes[number]][]> {
    const transactions = (await genQueryFlatPerCharacter(
      actorContext,
      character => character.getWalletTransactions({ where }),
    )).filter(([_, t]) => t.is_personal);

    const stationNames = await this.stationService.genAllStationNames(
      actorContext,
      transactions.map(([_, t]) => t.location_id),
    );

    return transactions.map(([character, t]) => [character.characterId, {
      transactionId: t.transaction_id,
      characterName: character.characterName,
      date: t.date,
      isBuy: t.is_buy,
      locationName: stationNames[t.location_id] ?? null,
      locationId: t.location_id,
      quantity: t.quantity,
      typeId: t.type_id,
      name: this.sdeData.types[t.type_id]?.name,
      categoryId: this.sdeData.categoryIdFromTypeId(t.type_id),
      unitPrice: t.unit_price,
    }]);
  }
}

function dateRangeWhere(range: DateRange): WhereOptions {
  if (range.from === null && range.to === null) {
    return {};
  }
  return {
    date: {
      ...(range.from === null ? {} : { [Op.gte]: range.from }),
      ...(range.to === null ? {} : { [Op.lt]: range.to }),
    },
  };
}

async function genMonthlyBrokerFees(characterIds: number[]): Promise<Map<string, number>> {
  const rows = await WalletJournalEntry.findAll({
    attributes: [
      'characterId',
      [fn('LEFT', col('date'), 7), 'month'],
      [fn('SUM', col('amount')), 'total'],
    ],
    where: { characterId: characterIds, ref_type: BROKER_FEE_TYPES },
    group: ['characterId', 'month'],
    raw: true,
  }) as unknown as MonthlyTotalRow[];
  return new Map(rows.map(row => [monthKey(row.characterId, row.month), -Number(row.total)]));
}

async function genMonthlyTraded(characterIds: number[]): Promise<Map<string, number>> {
  const rows = await WalletTransaction.findAll({
    attributes: [
      'characterId',
      [fn('LEFT', col('date'), 7), 'month'],
      [fn('SUM', literal('quantity * unit_price')), 'total'],
    ],
    where: { characterId: characterIds, is_personal: true },
    group: ['characterId', 'month'],
    raw: true,
  }) as unknown as MonthlyTotalRow[];
  return new Map(rows.map(row => [monthKey(row.characterId, row.month), Number(row.total)]));
}

type MonthlyTotalRow = { characterId: number; month: string; total: string | number };

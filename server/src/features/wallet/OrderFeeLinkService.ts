import { chunk } from 'lodash';
import { Op } from 'sequelize';
import { Service } from 'typedi';
import { MarketOrderClose } from '../market_order_book/MarketOrderClose';
import { MarketOrderOpen } from '../market_order_book/MarketOrderOpen';
import { OrderFee } from './OrderFee';
import { IssuedOrder, linkFeesToOrders } from './orderFees';
import { BROKER_FEE_TYPES } from './transactionFees';
import { WalletJournalEntry } from './WalletJournalEntry';

export type OrderFeeLinkResult = {
  fees: number;
  linked: number;
  feeIsk: number;
  linkedIsk: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Kept apart from WalletService so the sync job does not need EveSdeData loaded. */
@Service()
export default class OrderFeeLinkService {

  /**
   * Links the fees of the last `days` days that are not linked yet. Only orders still in the
   * stored book or closed since then can match, and a later modify overwrites `issued`, so run
   * it soon after the wallet sync.
   */
  public async genxLinkRecentFees(days: number): Promise<OrderFeeLinkResult> {
    const since = new Date(Date.now() - days * DAY_MS);
    const sinceDate = since.toISOString().slice(0, 19) + 'Z';
    const [journal, linked] = await Promise.all([
      WalletJournalEntry.findAll({
        attributes: ['id', 'characterId', 'date', 'ref_type', 'amount', 'context_id'],
        where: { ref_type: BROKER_FEE_TYPES, date: { [Op.gte]: sinceDate } },
        raw: true,
      }),
      OrderFee.findAll({
        attributes: ['journal_id'],
        where: { date: { [Op.gte]: sinceDate } },
        raw: true,
      }),
    ]);
    const linkedIds = new Set(linked.map(row => Number(row.journal_id)));
    const fees = (journal as unknown as JournalRow[])
      .filter(row => !linkedIds.has(Number(row.id)))
      .map(row => ({
        journalId: Number(row.id),
        characterId: Number(row.characterId),
        date: row.date,
        refType: row.ref_type,
        amount: -Number(row.amount),
        structureId: row.context_id === null ? null : Number(row.context_id),
      }));

    const ordersByIssued = await genOrdersIssuedAt(
      [...new Set(fees.map(fee => fee.date))],
      since,
    );
    const links = linkFeesToOrders(fees, date => ordersByIssued.get(date) ?? []);
    await OrderFee.bulkCreate(links.map(link => ({
      journal_id: link.journalId,
      character_id: link.characterId,
      date: link.date,
      order_id: link.orderId,
      type_id: link.typeId,
      is_buy: link.isBuy,
      location_id: link.locationId,
      price: link.price,
      volume_total: link.volumeTotal,
      amount: link.amount,
    })), { ignoreDuplicates: true });

    const sum = (rows: { amount: number }[]) => rows.reduce((total, row) => total + row.amount, 0);
    return {
      fees: fees.length,
      linked: links.length,
      feeIsk: Math.round(sum(fees)),
      linkedIsk: Math.round(sum(links)),
    };
  }
}

/** Stored orders, open or closed since `since`, last issued at one of `dates`, by ESI date. */
async function genOrdersIssuedAt(
  dates: string[],
  since: Date,
): Promise<Map<string, IssuedOrder[]>> {
  const attributes = [
    'order_id', 'type_id', 'location_id', 'is_buy', 'price', 'volume_total', 'volume_remain',
    'issued',
  ];
  const orders = new Map<number, IssuedOrder & { issued: string }>();
  for (const dateChunk of chunk(dates.map(date => new Date(date)), 500)) {
    const [open, closed] = await Promise.all([
      MarketOrderOpen.findAll({ attributes, where: { issued: dateChunk }, raw: true }),
      MarketOrderClose.findAll({
        attributes,
        where: { first_missed_at: { [Op.gte]: since }, issued: dateChunk },
        raw: true,
      }),
    ]);
    for (const row of [...closed, ...open] as unknown as OrderRow[]) {
      orders.set(Number(row.order_id), {
        orderId: Number(row.order_id),
        typeId: Number(row.type_id),
        locationId: Number(row.location_id),
        isBuy: Boolean(row.is_buy),
        price: Number(row.price),
        volumeTotal: Number(row.volume_total),
        volumeRemain: Number(row.volume_remain),
        issued: new Date(row.issued).toISOString().slice(0, 19) + 'Z',
      });
    }
  }
  const byIssued = new Map<string, IssuedOrder[]>();
  for (const { issued, ...order } of orders.values()) {
    byIssued.set(issued, [...(byIssued.get(issued) ?? []), order]);
  }
  return byIssued;
}

type JournalRow = {
  id: number | string;
  characterId: number | string;
  date: string;
  ref_type: string;
  amount: number | string;
  context_id: number | string | null;
};

type OrderRow = {
  order_id: number | string;
  type_id: number | string;
  location_id: number | string;
  is_buy: number | boolean;
  price: number | string;
  volume_total: number | string;
  volume_remain: number | string;
  issued: Date | string;
};

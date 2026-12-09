import { Request, Response } from 'express';
import Controller from '../../core/controller/Controller';
import { Service } from 'typedi';
import WalletService from './WalletService';
import HoldingsService from './HoldingsService';
import ActorContext from '../../core/actor_context/ActorContext';
import { optionalEsiTimestamp, optionalTypeId } from '../../lib/requestParams';

@Service()
export default class WalletController extends Controller {

  constructor(
    private readonly walletService: WalletService,
    private readonly holdingsService: HoldingsService,
  ) {
    super();
  }

  protected initController(): void {

    this.appGet(
      '/wallet_transactions',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const typeId = optionalTypeId(req.query.typeId);
        const output = await this.walletService.genWalletTransactionsForPage(
          actorContext,
          typeId,
        );
        res.json(output);
      },
    );

    this.appGet(
      '/transactions_page',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const from = optionalEsiTimestamp(req.query.from, 'from');
        const to = optionalEsiTimestamp(req.query.to, 'to');
        res.json(await this.walletService.genTransactionsPage(actorContext, { from, to }));
      },
    );

    this.appGet(
      '/holdings',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        res.json(await this.holdingsService.genxHoldings(actorContext));
      },
    );
  }
}

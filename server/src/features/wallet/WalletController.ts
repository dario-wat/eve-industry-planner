import { Request, Response } from 'express';
import Controller from '../../core/controller/Controller';
import { Service } from 'typedi';
import WalletService from './WalletService';
import ActorContext from '../../core/actor_context/ActorContext';
import { optionalEsiTimestamp, optionalTypeId } from '../../lib/requestParams';

@Service()
export default class WalletController extends Controller {

  constructor(
    private readonly walletService: WalletService,
  ) {
    super();
  }

  protected initController(): void {

    this.appGet(
      '/wallet_transactions',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const typeId = optionalTypeId(req.query.typeId);
        if (typeId === undefined) {
          res.status(400).send('typeId must be a positive integer');
          return;
        }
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
        const from = optionalEsiTimestamp(req.query.from);
        const to = optionalEsiTimestamp(req.query.to);
        if (from === undefined || to === undefined) {
          res.status(400).send('from and to must be dates');
          return;
        }
        res.json(await this.walletService.genTransactionsPage(actorContext, { from, to }));
      },
    );
  }
}

import { Request, Response } from 'express';
import { Service } from 'typedi';
import Controller from '../../core/controller/Controller';
import ActorContext from '../../core/actor_context/ActorContext';
import TradeService from './TradeService';
import TradeActivityService from './TradeActivityService';
import { requirePositiveInt } from '../../lib/requestParams';

@Service()
export default class TradeController extends Controller {

  constructor(
    private readonly tradeService: TradeService,
    private readonly tradeActivityService: TradeActivityService,
  ) {
    super();
  }

  protected initController(): void {
    this.appGet(
      '/trade_fee_rates',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        res.json(await this.tradeService.genxFeeRates(actorContext));
      },
    );

    this.appGet(
      '/trade_scan',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        res.json(await this.tradeService.genxScan(actorContext));
      },
    );

    this.appGet(
      '/trade_book/:typeId',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const typeId = requirePositiveInt(req.params.typeId, 'typeId');
        res.json(await this.tradeService.genxBook(actorContext, typeId));
      },
    );

    this.appGet(
      '/trade_activity/:typeId',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const typeId = requirePositiveInt(req.params.typeId, 'typeId');
        res.json(await this.tradeActivityService.genxActivity(actorContext, typeId));
      },
    );
  }
}

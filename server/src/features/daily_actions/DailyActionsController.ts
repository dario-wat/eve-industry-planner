import { Request, Response } from 'express';
import { Service } from 'typedi';
import ActorContext from '../../core/actor_context/ActorContext';
import Controller from '../../core/controller/Controller';
import DailyActionScorecardService from './DailyActionScorecardService';
import DailyActionsService from './DailyActionsService';

@Service()
export default class DailyActionsController extends Controller {

  constructor(
    private readonly dailyActionsService: DailyActionsService,
    private readonly scorecardService: DailyActionScorecardService,
  ) {
    super();
  }

  protected initController(): void {
    this.appGet(
      '/daily_actions',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        res.json(await this.dailyActionsService.genxActionsForPage(actorContext));
      },
    );
    this.appGet(
      '/daily_actions/scorecard',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        res.json(await this.scorecardService.genxScorecard(actorContext));
      },
    );
  }
}

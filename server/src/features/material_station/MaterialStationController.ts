import { Request, Response } from 'express';
import { Service } from 'typedi';
import MaterialStationService from './MaterialStationService';
import Controller from '../../core/controller/Controller';
import ActorContext from '../../core/actor_context/ActorContext';
import { MaterialStationRes } from '@internal/shared';
import { BadRequestError, requireIntArray } from '../../lib/requestParams';

@Service()
export default class MaterialStationController extends Controller {

  constructor(
    private readonly materialStationService: MaterialStationService,
  ) {
    super();
  }

  protected initController(): void {
    this.appGet(
      '/material_stations',
      async (_req: Request, res: Response, actorContext: ActorContext) => {
        const stations = await this.materialStationService.genQuery(actorContext);
        res.json(stations);
      },
    );

    this.appPost(
      '/material_stations_update',
      async (req: Request, res: Response, actorContext: ActorContext) => {
        const body: unknown = req.body.stations;
        if (!Array.isArray(body)) {
          throw new BadRequestError('stations must be an array');
        }
        const stations = await this.materialStationService.genUpdate(
          actorContext,
          requireIntArray(
            body.map((s: Partial<MaterialStationRes> | null) => s?.station_id),
            'stations.station_id',
          ),
        );
        res.json(stations);
      },
    );
  }
}

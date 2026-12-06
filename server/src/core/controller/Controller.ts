import { Router, Request, Response } from 'express';
import ActorContext from '../actor_context/ActorContext';
import { BadRequestError } from '../../lib/requestParams';

/** Helper type for the improved controller handler. */
type RouterHandlerFn = (
  req: Request,
  res: Response,
  actorContext: ActorContext,
) => Promise<void>;

/**
 * Every controller should use ActorContext, but getting it (untyped)
 * from res.locals.actorContext is a bit clumsy.
 * So we use this class to do that. It provides several improved functions
 * that are alternatives to app.get, app.post and so on, that better handle
 * ActorContexts.
 *
 * Also changing controllers to classes makes dependency injection better
 * since we can inject into constructor params instead of using Container.
 */
export default abstract class Controller {

  private router: Router = Router();

  /** This should be called to initialize this controller. */
  public init(app: Router): void {
    app.use('/', this.router);

    this.initController();
  }

  /** This is where all the logic for the controllers go. */
  protected abstract initController(): void;

  /** Helper function to define a `get` endpoint. */
  protected appGet(route: string, handler: RouterHandlerFn): void {
    this.router.get(route, wrapHandler('GET', route, handler));
  }

  /** Helper function to define `post` endpoint. */
  protected appPost(route: string, handler: RouterHandlerFn): void {
    this.router.post(route, wrapHandler('POST', route, handler));
  }

  /** Helper function to define 'delete' endpoint. */
  protected appDelete(route: string, handler: RouterHandlerFn): void {
    this.router.delete(route, wrapHandler('DELETE', route, handler));
  }
}

// Express 4 does not catch rejected async handlers; without this the request hangs.
function wrapHandler(method: string, route: string, handler: RouterHandlerFn) {
  return async (req: Request, res: Response): Promise<void> => {
    console.log(`${method} ${route}`);
    try {
      await handler(req, res, res.locals.actorContext);
    } catch (error) {
      if (error instanceof BadRequestError) {
        if (!res.headersSent) {
          res.status(400).send(error.message);
        }
        return;
      }
      console.error(`${method} ${route} failed`, error);
      if (!res.headersSent) {
        res.status(500).send(`${method} ${route} failed`);
      }
    }
  };
}

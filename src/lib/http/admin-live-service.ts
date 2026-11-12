import "server-only";
import { getLiveService } from "../live/application";
import type { ColdStartHttpService } from "./admin-cold-start";
import type { RuntimeEnvironment } from "../runtime/environment";

export function adminLiveService(
  environment: RuntimeEnvironment = process.env,
  service = getLiveService,
): ColdStartHttpService {
  return service(environment).app.coldStart;
}

import "server-only";
import { createDemoApplication } from "../runtime/application";
import { DEMO_SCENARIOS, type DemoScenario } from "../runtime/fixtures";
import type { RuntimeEnvironment } from "../runtime/environment";

export type HttpApplication = ReturnType<typeof createDemoApplication>;
export type ApplicationProvider = (scenario: DemoScenario) => Promise<HttpApplication>;
export class HttpConfigurationError extends Error {}

export function readDemoScenario(environment: RuntimeEnvironment): DemoScenario {
  const scenario = environment.SATYA_PULSE_DEMO_SCENARIO ?? "standard";
  if (!(DEMO_SCENARIOS as readonly string[]).includes(scenario)) throw new HttpConfigurationError();
  return scenario as DemoScenario;
}

/** Separate Next route bundles must share both the instance and a sticky initialization failure. */
export function createApplicationProvider(
  registry: { entry?: { scenario: DemoScenario; promise: Promise<HttpApplication> } },
  factory: typeof createDemoApplication = createDemoApplication,
): ApplicationProvider {
  return (scenario) => {
    if (!registry.entry) {
      const promise = Promise.resolve().then(async () => {
        const app = factory({ scenario });
        await app.initialize();
        return app;
      });
      registry.entry = { scenario, promise };
    }
    if (registry.entry.scenario !== scenario) throw new HttpConfigurationError();
    return registry.entry.promise;
  };
}

const key = Symbol.for("satya-pulse.http.demo-application.v1");
const shared = globalThis as typeof globalThis & { [key]?: Parameters<typeof createApplicationProvider>[0] };
shared[key] ??= {};
export const getApplication: ApplicationProvider = createApplicationProvider(shared[key]);

export class XPlatformAdapter {
  constructor(private readonly bearerToken?: string) {}

  async capabilityProbe(): Promise<{ available: false; reason: string }> {
    if (!this.bearerToken) {
      return { available: false, reason: "X_BEARER_TOKEN is not configured" };
    }
    return {
      available: false,
      reason: "Live endpoint permissions and collection behavior have not been verified",
    };
  }
}

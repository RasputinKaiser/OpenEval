export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build" &&
    !process.env.NODE_TEST_CONTEXT &&
    process.env.OPENEVAL_HISTORY_SERVICE !== "0"
  ) {
    const { startHistoryService } =
      await import("./lib/collection/history-service");
    startHistoryService();
  }
}

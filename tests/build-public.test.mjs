/* Positive and negative tests for scripts/build-public.mjs.
   Runs against a temporary fixture; never writes into the repository. */
import { runSelfTest } from "../scripts/build-public.mjs";

const summary = runSelfTest();
if (!summary.allPassed) process.exitCode = 1;

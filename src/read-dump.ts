import { toJobs } from "./adapters";
import { assertSingleProducer, detectDumpFormat, type DetectedProducer } from "./detect";
import { parseDump } from "./load";
import type { Job, ParseIssue } from "./types";

export type ReadDump = {
  jobs: Job[];
  issues: ParseIssue[];
  producer: DetectedProducer;
};

/**
 * Text to jobs, the same way for the working dump and a dump opened for compare.
 * Throws `DumpLoadError` or `MixedDumpError` when the file cannot be used at all.
 */
export function readDump(name: string, text: string): ReadDump {
  const { records, issues } = parseDump(name, text);
  const encoded = records.length > 0 && records.every((entry) => entry.encoded);
  const detection = detectDumpFormat(
    records.map((entry) => entry.record),
    { encoded },
  );
  assertSingleProducer(detection);
  return { jobs: toJobs(records, detection.producer), issues, producer: detection.producer };
}

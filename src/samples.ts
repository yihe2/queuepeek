import monday from "../samples/story/checkout-monday.jsonl?raw";
import tuesday from "../samples/story/checkout-tuesday.jsonl?raw";

export type BuiltInDump = {
  name: string;
  text: string;
};

/** The first-run demo: a checkout DLQ on a bad Monday. See docs/fixtures.md. */
export const SAMPLE: BuiltInDump = { name: "checkout-monday.jsonl", text: monday };

/** The same DLQ the next morning, for trying compare against the sample. */
export const SAMPLE_LATER: BuiltInDump = { name: "checkout-tuesday.jsonl", text: tuesday };

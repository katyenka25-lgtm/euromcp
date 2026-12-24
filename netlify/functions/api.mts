import type { Config } from "@netlify/functions";
import { handleRest } from "../../src/core/rest.js";
import { getDeps } from "../../src/core/runtime.js";

export default async (req: Request) => handleRest(req, await getDeps());

export const config: Config = {
  path: "/api/v1/*",
};

import { helperResponse } from "../../../lib/helper-response.ts";

export function GET(request: Request) {
  return helperResponse(request, false);
}

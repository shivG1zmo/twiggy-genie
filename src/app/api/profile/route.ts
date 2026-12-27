import { createProfileHandler } from "@/lib/profile-api";

export const runtime = "nodejs";

const handler = createProfileHandler();

export const GET = handler;
export const PUT = handler;

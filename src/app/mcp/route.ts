import { createMcpRequestHandler } from "@/lib/mcp-server";

export const runtime = "nodejs";

const handleMcpRequest = createMcpRequestHandler();

export const POST = handleMcpRequest;
export const GET = handleMcpRequest;
export const DELETE = handleMcpRequest;

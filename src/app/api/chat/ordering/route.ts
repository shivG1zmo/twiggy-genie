import { createChatOrderingPostHandler } from "@/lib/chat-ordering";

export const runtime = "nodejs";

export const POST = createChatOrderingPostHandler();

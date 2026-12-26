import { createEvaluationTokenPost } from "@/lib/evaluation-token";
import { createSupabaseEvaluationToken } from "@/lib/supabase-evaluation-token";

export const POST = createEvaluationTokenPost(createSupabaseEvaluationToken);

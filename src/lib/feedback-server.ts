import "server-only";

import { createHash } from "crypto";

import { MAX_OPEN_FEEDBACK_SUBMISSIONS } from "@/lib/feedback";
import { createAdminClient } from "@/lib/supabase/admin";

export interface FeedbackUsage {
  used: number;
  limit: number;
  remaining: number;
  submitterHash: string;
}

export function getFeedbackSubmitterHash(userId: string): string {
  return createHash("sha256")
    .update(`better-otu-feedback-v1:${userId}`)
    .digest("hex");
}

export async function getUserFeedbackUsage(
  userId: string,
): Promise<FeedbackUsage> {
  const submitterHash = getFeedbackSubmitterHash(userId);
  const admin = createAdminClient();

  const [bugsResult, featuresResult] = await Promise.all([
    admin
      .from("bug_reports")
      .select("id", { count: "exact", head: true })
      .eq("submitter_hash", submitterHash),
    admin
      .from("feature_suggestions")
      .select("id", { count: "exact", head: true })
      .eq("submitter_hash", submitterHash),
  ]);

  if (bugsResult.error) {
    throw bugsResult.error;
  }
  if (featuresResult.error) {
    throw featuresResult.error;
  }

  const used = (bugsResult.count ?? 0) + (featuresResult.count ?? 0);
  const limit = MAX_OPEN_FEEDBACK_SUBMISSIONS;
  const remaining = Math.max(0, limit - used);

  return { used, limit, remaining, submitterHash };
}

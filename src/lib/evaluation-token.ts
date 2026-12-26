import {
  EvaluationProfileValidationError,
  parseEvaluationProfile,
  type EvaluationProfile,
} from "./evaluation-profile";

export type EvaluationTokenCreator = (
  profile: EvaluationProfile,
) => Promise<string>;

const invalidProfileResponse = () =>
  Response.json({ error: "Invalid profile." }, { status: 400 });

export function createEvaluationTokenPost(
  createToken: EvaluationTokenCreator,
): (request: Request) => Promise<Response> {
  return async (request) => {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return invalidProfileResponse();
    }

    let profile: EvaluationProfile;
    try {
      profile = parseEvaluationProfile(body);
    } catch (error) {
      if (error instanceof EvaluationProfileValidationError) {
        return invalidProfileResponse();
      }
      throw error;
    }

    try {
      const token = await createToken(profile);
      if (!token) {
        throw new Error("No access token was returned.");
      }
      return Response.json(
        { token },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch {
      return Response.json(
        { error: "Unable to create evaluation token." },
        { status: 503 },
      );
    }
  };
}

import { z } from "zod";

export const incidentKeys = {
    lifecycle: "E2E_LIFECYCLE_INCIDENT_ID",
    conflict: "E2E_CONFLICT_INCIDENT_ID",
    "owner-assignment": "E2E_OWNER_ASSIGNMENT_INCIDENT_ID",
    comment: "E2E_COMMENT_INCIDENT_ID",
    "engineer-claim": "E2E_ENGINEER_CLAIM_INCIDENT_ID",
} as const;
export type IncidentLane = "read" | keyof typeof incidentKeys;
export class MissingIncidentFixture extends Error {}

export function selectIncidentId(environment: Record<string, string | undefined>, lane: IncidentLane): string | undefined {
    if (lane === "read") return environment.E2E_INCIDENT_ID;
    const entries = Object.entries(incidentKeys).map(([name, key]) => {
        if (!environment[key]) throw new MissingIncidentFixture(`Missing ${key} for an independently designated mutation fixture`);
        if (!z.uuid().safeParse(environment[key]).success) throw new Error(`Invalid ${key}`);
        return [name, environment[key]!.toLowerCase()] as const;
    });
    if (new Set(entries.map(([, id]) => id)).size !== entries.length) throw new Error("Mutation fixtures must use five distinct real incident IDs");
    return entries.find(([name]) => name === lane)![1];
}

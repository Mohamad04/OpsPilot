import { expect, test } from "vitest";
import { incidentKeys, MissingIncidentFixture, selectIncidentId } from "./incident-fixtures";

const fixtures = () => Object.fromEntries(Object.values(incidentKeys).map((key) => [key, crypto.randomUUID()]));
test("each mutation scenario selects a separate explicitly supplied incident", () => {
    const environment = { ...fixtures(), E2E_INCIDENT_ID: crypto.randomUUID() };
    const ids = Object.keys(incidentKeys).map(lane => selectIncidentId(environment, lane as keyof typeof incidentKeys));
    expect(new Set(ids).size).toBe(5);
    expect(selectIncidentId(environment, "read")).toBe(environment.E2E_INCIDENT_ID);
});
test("missing mutation IDs never fall back to the shared read incident", () => {
    expect(() => selectIncidentId({ E2E_INCIDENT_ID: crypto.randomUUID() }, "lifecycle")).toThrow(MissingIncidentFixture);
    expect(selectIncidentId({}, "read")).toBeUndefined();
});
test("duplicate and malformed mutation IDs cannot pass the fixture gate", () => {
    const environment = fixtures();
    expect(() => selectIncidentId({ ...environment, E2E_COMMENT_INCIDENT_ID: environment.E2E_LIFECYCLE_INCIDENT_ID }, "lifecycle")).toThrow(/distinct/);
    expect(() => selectIncidentId({ ...environment, E2E_COMMENT_INCIDENT_ID: "invented" }, "comment")).toThrow(/Invalid E2E_COMMENT_INCIDENT_ID/);
});

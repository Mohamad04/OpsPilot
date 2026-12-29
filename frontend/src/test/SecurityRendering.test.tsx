import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, test, vi } from "vitest";
import { IncidentList } from "../components/IncidentPresentation";
import IncidentTimeline from "../components/IncidentTimeline";
import { useIncidentEvents } from "../hooks/useIncidents";
import { eventFixture, incidentFixture, incidentPage, INCIDENT, ORG, USER } from "./incidentFixtures";

vi.mock("../hooks/useIncidents", () => ({ useIncidentEvents: vi.fn() }));

const payloads = [
    "<script>alert(document.domain)</script>",
    "<img src=x onerror=alert(1)>",
    "<svg onload=alert(1)>",
    "</p><iframe srcdoc='<script>alert(1)</script>'></iframe>",
    "<a href=javascript:alert(1)>click</a>",
    "&#60;img src=x onerror=alert(1)&#62;",
];

describe("stored content security", () => {
    test.each(payloads)("incident title renders as literal text: %s", payload => {
        const { container } = render(<MemoryRouter><IncidentList incidents={[incidentFixture({ title: payload })]} services={[]} /></MemoryRouter>);
        expect(screen.getByRole("link", { name: payload })).toHaveAttribute("href", `/incidents/${INCIDENT}`);
        expect(container.querySelector("script,img,svg,iframe,[onerror],[onload],a[href^='javascript:']")).toBeNull();
    });

    test.each(payloads)("timeline comment renders as literal text: %s", payload => {
        vi.mocked(useIncidentEvents).mockReturnValue({
            data: incidentPage([eventFixture({ eventType: "COMMENT_ADDED", actorUserId: USER, sourceAlertId: null, details: payload })]),
            isError: false, isFetching: false, refetch: vi.fn(),
        } as unknown as ReturnType<typeof useIncidentEvents>);
        const { container } = render(<MemoryRouter><IncidentTimeline organisationId={ORG} incidentId={INCIDENT} /></MemoryRouter>);
        expect(screen.getByText(payload)).toBeInTheDocument();
        expect(container.querySelector("script,img,svg,iframe,[onerror],[onload],a[href^='javascript:']")).toBeNull();
    });
});

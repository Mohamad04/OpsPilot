package com.opspilot.backend.e2e;

import com.opspilot.backend.application.AuthenticatedUserService;
import com.opspilot.backend.application.HealthCheckRunner;
import com.opspilot.backend.domain.*;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.oauth2.jwt.JwtDecoder;

import java.util.Map;
import java.util.Set;
import java.util.UUID;

/** The scheduler's internal runner has no manual REST API. This adapter adds identity and scope checks. */
public final class FixtureSingleCheck {
    public static final Set<String> LANES = Set.of("lifecycle", "conflict", "owner-assignment", "comment", "engineer-claim");
    private final UUID organisation, owner;
    private final Set<UUID> approvedServices;
    private final JwtDecoder decoder;
    private final AuthenticatedUserService users;
    private final OrganisationMembershipRepository memberships;
    private final MonitoredServiceRepository services;
    private final HealthCheckResultRepository results;
    private final HealthCheckRunner runner;
    private final LocalFixtureEndpoint endpoint;

    public FixtureSingleCheck(UUID organisation, UUID owner, Set<UUID> approvedServices, JwtDecoder decoder,
            AuthenticatedUserService users, OrganisationMembershipRepository memberships,
            MonitoredServiceRepository services, HealthCheckResultRepository results,
            HealthCheckRunner runner, LocalFixtureEndpoint endpoint) {
        this.organisation = organisation; this.owner = owner; this.approvedServices = Set.copyOf(approvedServices);
        this.decoder = decoder; this.users = users; this.memberships = memberships; this.services = services;
        this.results = results; this.runner = runner; this.endpoint = endpoint;
    }

    public void authorise(String token) {
        var jwt = decoder.decode(token);
        if (!Boolean.TRUE.equals(jwt.getClaim("email_verified"))
                || !"opspilot-e2e-owner".equals(jwt.getClaimAsString("preferred_username"))) throw new IllegalStateException("Dedicated identity required");
        var user = users.findByIdentityProviderSubject(jwt.getSubject());
        if (!owner.equals(user.getId()) || memberships.findByOrganisationIdAndUserId(organisation, user.getId())
                .filter(member -> member.getRole() == OrganisationRole.OWNER).isEmpty()) throw new IllegalStateException("OWNER membership required");
    }

    public Map<String, Object> check(String token, UUID serviceId, int expectedHttpStatus, UUID previousResult) {
        authorise(token);
        if (!approvedServices.contains(serviceId)) throw new IllegalStateException("Service not approved");
        var service = services.findByIdAndOrganisationId(serviceId, organisation).orElseThrow();
        if (!service.isEnabled() || service.getServiceType() != ServiceType.HTTP || service.getEnvironment() != Environment.TEST
                || LANES.stream().noneMatch(lane -> service.getName().equals("opspilot-e2e-p4e-v1-" + lane))
                || !service.getBaseUrl().equals(LocalFixtureEndpoint.BASE) || !service.getHealthEndpoint().equals(LocalFixtureEndpoint.PATH)) {
            throw new IllegalStateException("Unexpected service configuration");
        }
        var before = results.findFirstByOrganisationIdAndMonitoredServiceIdOrderByStartedAtDescIdDesc(organisation, serviceId);
        if (!java.util.Objects.equals(before.map(HealthCheckResult::getId).orElse(null), previousResult)) {
            throw new IllegalStateException("Observation history changed; reconcile without replay");
        }
        endpoint.respond(expectedHttpStatus);
        int hits = endpoint.requests();
        runner.check(serviceId);
        var after = results.findByOrganisationIdAndMonitoredServiceIdOrderByStartedAtDescIdDesc(organisation, serviceId, PageRequest.of(0, 2));
        if (after.isEmpty() || java.util.Objects.equals(after.getFirst().getId(), previousResult)
                || (previousResult == null && after.size() != 1)
                || (previousResult != null && (after.size() < 2 || !after.get(1).getId().equals(previousResult)))
                || endpoint.requests() != hits + 1 || !Integer.valueOf(expectedHttpStatus).equals(after.getFirst().getHttpStatusCode())
                || after.getFirst().getStatus() != (expectedHttpStatus == 200 ? HealthStatus.UP : HealthStatus.DOWN)) {
            throw new IllegalStateException("Single observation outcome is ambiguous; do not retry");
        }
        return Map.of("id", after.getFirst().getId(), "status", after.getFirst().getStatus(), "httpStatusCode", expectedHttpStatus);
    }
}

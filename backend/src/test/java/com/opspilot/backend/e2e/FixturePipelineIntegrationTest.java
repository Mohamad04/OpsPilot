package com.opspilot.backend.e2e;

import com.opspilot.backend.application.*;
import com.opspilot.backend.domain.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.json.JsonMapper;

import javax.sql.DataSource;
import java.time.Instant;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "opspilot.monitoring.enabled=false")
@AutoConfigureMockMvc
@Testcontainers
@org.springframework.test.annotation.DirtiesContext(classMode = org.springframework.test.annotation.DirtiesContext.ClassMode.AFTER_CLASS)
@Import(FixturePipelineIntegrationTest.TestPolicy.class)
class FixturePipelineIntegrationTest {
    @Container @ServiceConnection static PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.4-alpine");
    @Autowired MockMvc mvc;
    @Autowired JsonMapper json;
    @Autowired UserRepository users;
    @Autowired OrganisationMembershipRepository memberships;
    @Autowired MonitoredServiceRepository services;
    @Autowired HealthCheckResultRepository results;
    @Autowired HealthCheckRunner runner;
    @Autowired AuthenticatedUserService authenticatedUsers;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource source;
    @MockitoBean JwtDecoder decoder;
    private String subject;
    private UUID owner, alpha;

    @BeforeEach void disposableIdentityAndOnboarding() throws Exception {
        // ServiceConnection must win over every persistent development environment variable.
        try (var connection = source.getConnection()) { assertEquals(postgres.getJdbcUrl(), connection.getMetaData().getURL()); }
        subject = "e2e-fixture-" + UUID.randomUUID();
        owner = users.save(User.create(subject, "Fixture owner", subject + "@example.test")).getId();
        var response = mvc.perform(post("/api/organisations").with(jwt().jwt(token -> token.subject(subject)))
                .contentType("application/json").content(json.writeValueAsString(Map.of("name", "Disposable fixture", "slug", "fixture-" + UUID.randomUUID()))))
                .andExpect(status().isCreated()).andReturn();
        alpha = UUID.fromString(json.readTree(response.getResponse().getContentAsString()).path("id").asText());
        when(decoder.decode("approved-test-token")).thenReturn(token(true, "opspilot-e2e-owner"));
    }

    private Jwt token(boolean verified, String username) {
        return Jwt.withTokenValue("disposable-token").header("alg", "RS256").subject(subject)
                .claim("preferred_username", username).claim("email_verified", verified)
                .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(300)).build();
    }
    private UUID service(String lane) throws Exception {
        var response = mvc.perform(post("/api/organisations/" + alpha + "/monitored-services").with(jwt().jwt(token -> token.subject(subject)))
                .contentType("application/json").content(json.writeValueAsString(Map.of("name", "opspilot-e2e-p4e-v1-" + lane,
                        "serviceType", "HTTP", "environment", "TEST", "baseUrl", LocalFixtureEndpoint.BASE, "healthEndpoint", "/health", "owner", "OpsPilot E2E"))))
                .andExpect(status().isCreated()).andReturn();
        return UUID.fromString(json.readTree(response.getResponse().getContentAsString()).path("id").asText());
    }
    private FixtureSingleCheck checker(LocalFixtureEndpoint endpoint, Set<UUID> ids) {
        return new FixtureSingleCheck(alpha, owner, ids, decoder, authenticatedUsers, memberships, services, results, runner, endpoint);
    }
    private UUID incident(UUID service) {
        return jdbc.queryForObject("select id from incidents where organisation_id=? and monitored_service_id=? and status in ('OPEN','ACKNOWLEDGED','INVESTIGATING','MITIGATED')", UUID.class, alpha, service);
    }
    private void transition(UUID id, String target, int expectedStatus) throws Exception {
        long version = jdbc.queryForObject("select version from incidents where id=? and organisation_id=?", Long.class, id, alpha);
        mvc.perform(patch("/api/organisations/" + alpha + "/incidents/" + id + "/status").with(jwt().jwt(token -> token.subject(subject)))
                .contentType("application/json").content(json.writeValueAsString(Map.of("status", target, "expectedVersion", version))))
                .andExpect(status().is(expectedStatus));
    }
    private long count(String table) {
        // Fixed test-owned identifiers only. This function never accepts runtime input or writes records.
        return jdbc.queryForObject("select count(*) from " + table + " where organisation_id=?", Long.class, alpha);
    }

    @Test @org.junit.jupiter.api.Timeout(120)
    void realProvisionerProducesExactlyTheReviewedInventoryAndRerunsWithoutWrites(@org.junit.jupiter.api.io.TempDir java.nio.file.Path directory) throws Exception {
        alpha = createOrganisation("opspilot-e2e-alpha-20261102-01");
        UUID beta = createOrganisation("opspilot-e2e-beta-20261102-01");
        var target = new HashMap<String, Object>();
        target.put("organisationId", alpha); target.put("betaId", beta); target.put("ownerId", owner);
        for (var role : List.of(OrganisationRole.ENGINEER, OrganisationRole.VIEWER)) {
            String identity = "fixture-" + UUID.randomUUID();
            UUID id = users.save(User.create(identity, "Fixture member", identity + "@example.test")).getId();
            mvc.perform(post("/api/organisations/" + alpha + "/members").with(jwt().jwt(token -> token.subject(subject)))
                    .contentType("application/json").content(json.writeValueAsString(Map.of("userId", id, "role", role))))
                    .andExpect(status().isCreated());
            target.put(role == OrganisationRole.ENGINEER ? "engineerId" : "viewerId", id);
        }
        try (var endpoint = new LocalFixtureEndpoint()) {
            assertEquals(42, runProvisionerBridge(directory, target, endpoint));
            assertEquals(105, endpoint.requests());
            assertEquals(0, runProvisionerBridge(directory, target, endpoint));
            assertEquals(105, endpoint.requests());
        }
        assertEquals(105, count("health_check_results")); assertEquals(21, count("alerts"));
        assertEquals(21, count("incidents")); assertEquals(21, count("incident_alerts")); assertEquals(95, count("incident_events"));
        assertEquals(5, count("alert_evaluation_states")); assertEquals(0, count("alert_rules"));
        assertEquals(16, jdbc.queryForObject("select count(*) from incidents where organisation_id=? and status='RESOLVED'", Long.class, alpha));
        assertEquals(5, jdbc.queryForObject("select count(*) from incidents where organisation_id=? and status='OPEN' and assigned_user_id is null", Long.class, alpha));
        assertEquals(0, jdbc.queryForObject("select count(*) from alerts where organisation_id=? and status='ACTIVE'", Long.class, alpha));
        assertEquals(0, jdbc.queryForObject("select count(*) from monitored_services where organisation_id=? and enabled", Long.class, alpha));
    }

    private UUID createOrganisation(String slug) throws Exception {
        var response = mvc.perform(post("/api/organisations").with(jwt().jwt(token -> token.subject(subject)))
                .contentType("application/json").content(json.writeValueAsString(Map.of("name", "Disposable fixture", "slug", slug))))
                .andExpect(status().isCreated()).andReturn();
        return UUID.fromString(json.readTree(response.getResponse().getContentAsString()).path("id").asText());
    }

    private int runProvisionerBridge(java.nio.file.Path directory, Map<String, Object> target, LocalFixtureEndpoint endpoint) throws Exception {
        var process = new ProcessBuilder("node", "src/test/resources/fixture-bridge.mjs").redirectError(ProcessBuilder.Redirect.INHERIT).start();
        var timeout = java.util.concurrent.Executors.newSingleThreadScheduledExecutor();
        timeout.schedule(process::destroyForcibly, 90, java.util.concurrent.TimeUnit.SECONDS);
        int writes = 0; boolean complete = false;
        try (var input = process.inputReader(); var output = process.outputWriter()) {
            output.write(json.writeValueAsString(Map.of("path", directory.resolve("manifest.json").toString(), "target", target)) + "\n"); output.flush();
            FixtureSingleCheck checker = null;
            String line;
            while ((line = input.readLine()) != null) {
                var message = json.readTree(line);
                String kind = message.path("kind").asText();
                Object body;
                if (kind.equals("complete")) { assertEquals(5, message.path("selection").size()); complete = true; break; }
                if (kind.equals("bind")) {
                    var ids = new HashSet<UUID>(); message.path("serviceIds").forEach(id -> ids.add(UUID.fromString(id.asText())));
                    assertEquals(5, ids.size()); checker = checker(endpoint, ids); body = Map.of();
                } else if (kind.equals("check")) {
                    assertNotNull(checker);
                    String previous = message.path("previousResultId").asText("");
                    body = checker.check("approved-test-token", UUID.fromString(message.path("serviceId").asText()),
                            message.path("httpStatusCode").asInt(), previous.isEmpty() ? null : UUID.fromString(previous));
                } else {
                    assertEquals("api", kind, "Bridge must finish rather than silently pass a failed provisioner");
                    String method = message.path("method").asText(); String path = message.path("path").asText();
                    var request = org.springframework.test.web.servlet.request.MockMvcRequestBuilders.request(org.springframework.http.HttpMethod.valueOf(method), path)
                            .with(jwt().jwt(token -> token.subject(subject)));
                    if (!message.path("body").isMissingNode()) request.contentType("application/json").content(json.writeValueAsString(message.path("body")));
                    var response = mvc.perform(request).andReturn().getResponse();
                    assertTrue(response.getStatus() >= 200 && response.getStatus() < 300, "Actual API contract rejected a provisioner operation");
                    body = json.readTree(response.getContentAsString());
                    if (!method.equals("GET")) writes++;
                }
                output.write(json.writeValueAsString(Map.of("ok", true, "body", body)) + "\n"); output.flush();
            }
            assertTrue(complete, "Real provisioner did not complete");
            assertTrue(process.waitFor(5, java.util.concurrent.TimeUnit.SECONDS)); assertEquals(0, process.exitValue());
        } finally { process.destroyForcibly(); timeout.shutdownNow(); }
        return writes;
    }

    @Test void recoveryDoesNotResolveIncidentAndFurtherOutagesReuseTheOngoingIncident() throws Exception {
        UUID service = service("lifecycle");
        try (var endpoint = new LocalFixtureEndpoint()) {
            var checker = checker(endpoint, Set.of(service)); UUID previous = null;
            for (int index = 0; index < 3; index++) previous = (UUID) checker.check("approved-test-token", service, 503, previous).get("id");
            UUID first = incident(service);
            transition(first, "ACKNOWLEDGED", 200); transition(first, "RESOLVED", 409);
            for (int index = 0; index < 2; index++) previous = (UUID) checker.check("approved-test-token", service, 200, previous).get("id");
            assertEquals(first, incident(service));
            for (int index = 0; index < 3; index++) previous = (UUID) checker.check("approved-test-token", service, 503, previous).get("id");
            assertEquals(first, incident(service)); assertEquals(1, count("incidents")); assertEquals(2, count("alerts"));
            for (int index = 0; index < 2; index++) previous = (UUID) checker.check("approved-test-token", service, 200, previous).get("id");
            transition(first, "RESOLVED", 200);
            for (int index = 0; index < 3; index++) previous = (UUID) checker.check("approved-test-token", service, 503, previous).get("id");
            assertNotEquals(first, incident(service)); assertEquals(2, count("incidents"));
            transition(first, "INVESTIGATING", 409);
        }
    }

    @Test void unauthorisedForeignDisabledAndStaleChecksNeverProbeOrAddResults() throws Exception {
        UUID service = service("comment");
        try (var endpoint = new LocalFixtureEndpoint()) {
            var checker = checker(endpoint, Set.of(service));
            when(decoder.decode("unverified")).thenReturn(token(false, "opspilot-e2e-owner"));
            when(decoder.decode("wrong-user")).thenReturn(token(true, "another-account"));
            assertThrows(IllegalStateException.class, () -> checker.check("unverified", service, 503, null));
            assertThrows(IllegalStateException.class, () -> checker.check("wrong-user", service, 503, null));
            assertThrows(IllegalStateException.class, () -> checker.check("approved-test-token", UUID.randomUUID(), 503, null));
            var foreign = new FixtureSingleCheck(UUID.randomUUID(), owner, Set.of(service), decoder, authenticatedUsers, memberships, services, results, runner, endpoint);
            assertThrows(IllegalStateException.class, () -> foreign.check("approved-test-token", service, 503, null));
            assertEquals(0, endpoint.requests()); assertEquals(0, count("health_check_results"));
            var receipt = checker.check("approved-test-token", service, 503, null);
            assertThrows(IllegalStateException.class, () -> checker.check("approved-test-token", service, 503, null));
            assertEquals(1, endpoint.requests());
            mvc.perform(patch("/api/organisations/" + alpha + "/monitored-services/" + service + "/disable").with(jwt().jwt(token -> token.subject(subject)))).andExpect(status().isOk());
            assertThrows(IllegalStateException.class, () -> checker.check("approved-test-token", service, 503, (UUID) receipt.get("id")));
            assertEquals(1, endpoint.requests());
        }
    }

    @Test void databaseIdentityLockAndStandaloneContextRemainNonMutating() throws Exception {
        String system = jdbc.queryForObject("select system_identifier::text from pg_control_system()", String.class);
        String database = postgres.getDatabaseName();
        assertThrows(IllegalStateException.class, () -> new FixtureDatabaseGuard(source, "wrong_database", system, alpha));
        assertThrows(IllegalStateException.class, () -> new FixtureDatabaseGuard(source, database, "0", alpha));
        try (var guard = new FixtureDatabaseGuard(source, database, system, alpha)) {
            guard.requireConnected();
            assertThrows(IllegalStateException.class, () -> new FixtureDatabaseGuard(source, database, system, alpha));
        }
        try (var guard = new FixtureDatabaseGuard(source, database, system, alpha); var context = FixtureHarness.context(source)) {
            guard.requireConnected();
            assertTrue(context.getBeansOfType(HealthCheckScheduler.class).isEmpty());
            assertTrue(context.getBeansOfType(org.flywaydb.core.Flyway.class).isEmpty());
            assertEquals(0, count("health_check_results")); assertEquals(0, count("incidents"));
        }
        assertEquals(1, jdbc.queryForObject("select 1", Integer.class));
    }

    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods = false)
    static class TestPolicy {
        @Bean @Primary HealthTargetPolicy fixturePolicy(com.opspilot.backend.config.MonitoringProperties properties) { return new LocalFixtureEndpoint.Policy(properties); }
    }
}

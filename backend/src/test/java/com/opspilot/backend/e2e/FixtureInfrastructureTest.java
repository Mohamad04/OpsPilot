package com.opspilot.backend.e2e;

import com.opspilot.backend.application.*;
import com.opspilot.backend.config.MonitoringProperties;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.springframework.security.oauth2.jwt.Jwt;
import tools.jackson.databind.json.JsonMapper;

import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class FixtureInfrastructureTest {
    private final MonitoringProperties properties = new MonitoringProperties(60000, 10000, 1000, 3000, 1, List.of(8765, 80, 443));

    @Test void exactTestDestinationAndOriginalStringsAreRequired() {
        var policy = new LocalFixtureEndpoint.Policy(properties);
        assertEquals("127.0.0.1", policy.validate(LocalFixtureEndpoint.BASE, "/health").address().getHostAddress());
        for (String base : List.of("http://localhost:8765", "http://127.0.0.2:8765", "http://127.0.0.1:8766", "https://127.0.0.1:8765",
                "http://127.0.0.1:8765/", "http://user@127.0.0.1:8765", "http://127.0.0.1:8765?x=1", "http://127.0.0.1:8765#x",
                "http://2130706433:8765", "http://[::1]:8765", "http://10.0.0.1:8765", "http://example.com")) {
            assertThrows(HealthTargetPolicy.BlockedTargetException.class, () -> policy.validate(base, "/health"));
        }
        for (String path : List.of("/other", "/health?x=1", "/health#x", "//127.0.0.1/health", "/a/../health", "/%68ealth", "/health/")) {
            assertThrows(HealthTargetPolicy.BlockedTargetException.class, () -> policy.validate(LocalFixtureEndpoint.BASE, path));
        }
    }

    @Test void productionPolicyStillRejectsLoopbackAndPrivateDestinationsEvenWithAllowedPort() {
        var production = new HealthTargetPolicy(properties);
        for (String base : List.of(LocalFixtureEndpoint.BASE, "http://localhost:8765", "http://10.0.0.1", "http://192.168.1.1", "http://169.254.169.254", "http://[::1]")) {
            assertThrows(HealthTargetPolicy.BlockedTargetException.class, () -> production.validate(base, "/health"));
        }
    }

    @Test void simulatorOnlyServesExactHealthGetAndShutsDown() throws Exception {
        var client = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();
        try (var endpoint = new LocalFixtureEndpoint()) {
            for (int status : List.of(200, 503, 200)) {
                endpoint.respond(status);
                assertEquals(status, client.send(HttpRequest.newBuilder(URI.create(LocalFixtureEndpoint.BASE + "/health")).build(), HttpResponse.BodyHandlers.discarding()).statusCode());
            }
            assertEquals(400, client.send(HttpRequest.newBuilder(URI.create(LocalFixtureEndpoint.BASE + "/health?other=1")).build(), HttpResponse.BodyHandlers.discarding()).statusCode());
            assertEquals(400, client.send(HttpRequest.newBuilder(URI.create(LocalFixtureEndpoint.BASE + "/health")).POST(HttpRequest.BodyPublishers.noBody()).build(), HttpResponse.BodyHandlers.discarding()).statusCode());
            assertThrows(IllegalArgumentException.class, () -> endpoint.respond(302));
            assertEquals(3, endpoint.requests());
            assertThrows(java.io.IOException.class, LocalFixtureEndpoint::new);
        }
        try (var endpoint = new LocalFixtureEndpoint()) { assertEquals(0, endpoint.requests()); }
    }

    @Test void realProbeDoesNotFollowRedirects() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1", 8765), 0);
        var trap = new AtomicInteger();
        server.createContext("/health", exchange -> { exchange.getResponseHeaders().set("Location", LocalFixtureEndpoint.BASE + "/trap"); exchange.sendResponseHeaders(302, -1); exchange.close(); });
        server.createContext("/trap", exchange -> { trap.incrementAndGet(); exchange.sendResponseHeaders(200, -1); exchange.close(); });
        var deadlines = Executors.newSingleThreadScheduledExecutor();
        try {
            server.start();
            var probe = new HttpHealthProbe(properties, new LocalFixtureEndpoint.Policy(properties), Clock.systemUTC(), deadlines);
            var observation = probe.check(new HealthCheckTarget(UUID.randomUUID(), UUID.randomUUID(), LocalFixtureEndpoint.BASE, "/health"));
            assertEquals(302, observation.httpStatusCode()); assertEquals(0, trap.get());
        } finally { server.stop(0); deadlines.shutdownNow(); }
    }

    @Test void liveEntrypointRejectsWrongTargetBeforeOpeningContext() {
        var json = JsonMapper.builder().build();
        var valid = new HashMap<String, Object>(Map.of("approval", FixtureHarness.APPROVAL, "organisationId", FixtureHarness.ALPHA.toString(),
                "ownerId", FixtureHarness.OWNER.toString(), "jdbcUrl", "jdbc:postgresql://127.0.0.1:5432/opspilot", "systemIdentifier", "1234567890123456789", "monitoringDisabledConfirmed", true));
        assertDoesNotThrow(() -> FixtureHarness.validateLiveTarget(json.valueToTree(valid)));
        for (String key : List.of("approval", "organisationId", "ownerId", "jdbcUrl", "systemIdentifier", "monitoringDisabledConfirmed")) {
            var invalid = new HashMap<>(valid); invalid.remove(key);
            assertThrows(IllegalArgumentException.class, () -> FixtureHarness.validateLiveTarget(json.valueToTree(invalid)));
        }
    }

    @Test void realJwtValidatorRejectsWrongIssuerAudienceAndExpiredTokens() {
        var validator = FixtureHarness.validator();
        java.util.function.BiFunction<String, String, Jwt> token = (issuer, audience) -> Jwt.withTokenValue("disposable-test")
                .header("alg", "RS256").subject("subject").issuer(issuer).audience(List.of(audience))
                .issuedAt(Instant.now().minusSeconds(30)).expiresAt(Instant.now().plusSeconds(300)).build();
        assertFalse(validator.validate(token.apply(FixtureHarness.ISSUER, "opspilot-backend")).hasErrors());
        assertTrue(validator.validate(token.apply("http://wrong.invalid", "opspilot-backend")).hasErrors());
        assertTrue(validator.validate(token.apply(FixtureHarness.ISSUER, "other-client")).hasErrors());
        assertTrue(validator.validate(Jwt.withTokenValue("expired").header("alg", "RS256").issuer(FixtureHarness.ISSUER)
                .audience(List.of("opspilot-backend")).issuedAt(Instant.now().minusSeconds(600)).expiresAt(Instant.now().minusSeconds(120)).build()).hasErrors());
    }

    @Test void preparesOnlyTheTestClasspathForExplicitStandaloneLaunch() throws Exception {
        Path output = Path.of("target/e2e-harness-classpath.txt");
        Files.createDirectories(output.getParent());
        Files.writeString(output, System.getProperty("java.class.path"));
        assertTrue(Files.readString(output).contains("test-classes"));
        assertTrue(FixtureHarness.class.getProtectionDomain().getCodeSource().getLocation().toString().endsWith("/test-classes/"));
    }
}

package com.opspilot.backend.e2e;

import com.opspilot.backend.application.*;
import com.opspilot.backend.config.MonitoringProperties;
import com.opspilot.backend.domain.*;
import org.flywaydb.core.Flyway;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.*;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.*;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.security.oauth2.core.*;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import javax.sql.DataSource;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.*;

/** Explicit stdin-only program, compiled under target/test-classes and never packaged. */
public final class FixtureHarness {
    public static final UUID ALPHA = UUID.fromString("1bed9132-041e-4ccc-b39c-b8812dd8208f");
    public static final UUID OWNER = UUID.fromString("e5811a46-3e51-4212-8705-86e93a5e22f6");
    public static final String APPROVAL = "PROVISION_OPSPILOT_ALPHA_21_V1";
    public static final String ISSUER = "http://localhost:8082/realms/opspilot";

    public static void validateLiveTarget(JsonNode init) {
        if (!APPROVAL.equals(init.path("approval").asText())
                || !ALPHA.toString().equals(init.path("organisationId").asText())
                || !OWNER.toString().equals(init.path("ownerId").asText())
                || !"jdbc:postgresql://127.0.0.1:5432/opspilot".equals(init.path("jdbcUrl").asText())
                || !init.path("systemIdentifier").asText().matches("[0-9]{10,20}")
                || !init.path("monitoringDisabledConfirmed").asBoolean()) throw new IllegalArgumentException("Target not approved");
    }

    public static JwtDecoder decoder() {
        NimbusJwtDecoder decoder = JwtDecoders.fromIssuerLocation(ISSUER);
        decoder.setJwtValidator(validator());
        return decoder;
    }

    public static OAuth2TokenValidator<Jwt> validator() {
        OAuth2TokenValidator<Jwt> audience = jwt -> jwt.getAudience().contains("opspilot-backend")
                ? OAuth2TokenValidatorResult.success()
                : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token"));
        return new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer(ISSUER), audience);
    }

    public static void main(String[] args) {
        // Do not send ORM, connection, authentication or exception diagnostics to the protocol/logs.
        ((ch.qos.logback.classic.LoggerContext) LoggerFactory.getILoggerFactory()).getLogger("ROOT").setLevel(ch.qos.logback.classic.Level.OFF);
        var json = JsonMapper.builder().build();
        try (var input = new BufferedReader(new InputStreamReader(System.in))) {
            JsonNode init = json.readTree(Objects.requireNonNull(input.readLine()));
            validateLiveTarget(init);
            var source = new DriverManagerDataSource(init.path("jdbcUrl").asText(),
                    init.path("databaseUser").asText(), init.path("databasePassword").asText());
            try (var guard = new FixtureDatabaseGuard(source, "opspilot", init.path("systemIdentifier").asText(), ALPHA)) {
                // Validation only: no migrate, baseline, repair or clean entry point exists here.
                Flyway.configure().dataSource(source).locations("classpath:db/migration")
                        .baselineOnMigrate(false).cleanDisabled(true).load().validate();
                try (var context = context(source)) {
                    JwtDecoder decoder = decoder();
                    checker(context, null, decoder, Set.of()).authorise(init.path("token").asText());
                    try (var endpoint = new LocalFixtureEndpoint()) {
                        var checker = checker(context, endpoint, decoder, Set.of());
                        System.out.println("{\"ok\":true,\"ready\":true}");
                        boolean bound = false;
                        String line;
                        while ((line = input.readLine()) != null) {
                            guard.requireConnected();
                            JsonNode command = json.readTree(line);
                            if (command.path("operation").asText().equals("bind") && !bound) {
                                Set<UUID> ids = new HashSet<>();
                                command.path("serviceIds").forEach(id -> ids.add(UUID.fromString(id.asText())));
                                if (ids.size() != 5 || command.path("serviceIds").size() != 5) throw new IllegalArgumentException();
                                checker = checker(context, endpoint, decoder, ids);
                                checker.authorise(command.path("token").asText());
                                bound = true;
                                System.out.println("{\"ok\":true,\"bound\":true}");
                            } else if (command.path("operation").asText().equals("check") && bound) {
                                String previous = command.path("previousResultId").asText("");
                                var result = checker.check(command.path("token").asText(), UUID.fromString(command.path("serviceId").asText()),
                                        command.path("httpStatusCode").asInt(), previous.isEmpty() ? null : UUID.fromString(previous));
                                System.out.println(json.writeValueAsString(Map.of("ok", true, "result", result)));
                            } else throw new IllegalArgumentException();
                        }
                    }
                }
            }
        } catch (Exception failure) {
            System.out.println("{\"ok\":false,\"error\":\"Harness stopped; reconcile pending operation without replay\"}");
            System.exit(1);
        }
    }

    static FixtureSingleCheck checker(AnnotationConfigApplicationContext context, LocalFixtureEndpoint endpoint, JwtDecoder decoder, Set<UUID> ids) {
        return new FixtureSingleCheck(ALPHA, OWNER, ids, decoder, context.getBean(AuthenticatedUserService.class),
                context.getBean(OrganisationMembershipRepository.class), context.getBean(MonitoredServiceRepository.class),
                context.getBean(HealthCheckResultRepository.class), context.getBean(HealthCheckRunner.class), endpoint);
    }

    static AnnotationConfigApplicationContext context(DataSource source) {
        var context = new AnnotationConfigApplicationContext();
        context.registerBean(DataSource.class, () -> source, definition -> definition.setDestroyMethodName(""));
        context.register(Configuration.class);
        context.refresh();
        return context;
    }

    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods = false)
    @EnableJpaRepositories(basePackageClasses = UserRepository.class)
    @EnableTransactionManagement
    @Import({HealthCheckRunner.class, HealthCheckStore.class, HttpHealthProbe.class, AlertEvaluationEngine.class,
            IncidentCorrelationService.class, AuthenticatedUserService.class})
    public static class Configuration {
        @Bean LocalContainerEntityManagerFactoryBean entityManagerFactory(DataSource source) {
            var factory = new LocalContainerEntityManagerFactoryBean();
            factory.setDataSource(source); factory.setPackagesToScan("com.opspilot.backend.domain");
            factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
            factory.setJpaPropertyMap(Map.of("hibernate.hbm2ddl.auto", "validate", "hibernate.show_sql", "false",
                    "hibernate.physical_naming_strategy", "org.hibernate.boot.model.naming.PhysicalNamingStrategySnakeCaseImpl"));
            return factory;
        }
        @Bean JpaTransactionManager transactionManager(jakarta.persistence.EntityManagerFactory factory) { return new JpaTransactionManager(factory); }
        @Bean Clock clock() { return Clock.systemUTC(); }
        @Bean MonitoringProperties properties() { return new MonitoringProperties(60000, 10000, 1000, 3000, 1, List.of(8765)); }
        @Bean HealthTargetPolicy policy(MonitoringProperties properties) { return new LocalFixtureEndpoint.Policy(properties); }
        @Bean(destroyMethod = "shutdownNow") ScheduledExecutorService healthCheckDeadlines() { return Executors.newSingleThreadScheduledExecutor(); }
        // No component scan, web server, scheduler, Flyway initializer or SQL initializer.
    }
}

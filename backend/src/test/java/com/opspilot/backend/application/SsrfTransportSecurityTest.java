package com.opspilot.backend.application;

import com.opspilot.backend.config.MonitoringProperties;
import com.opspilot.backend.domain.HealthStatus;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.SocketTimeoutException;
import java.time.Clock;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.*;

class SsrfTransportSecurityTest {
    @ParameterizedTest
    @ValueSource(strings = {"127.0.0.1", "127.1", "2130706433", "[::1]", "[::ffff:127.0.0.1]",
            "10.0.0.1", "172.16.0.1", "192.168.0.1", "169.254.169.254", "localhost"})
    void productionPolicyBlocksPrivateTargetsBeforeAnySocketConnect(String host) throws Exception {
        try (var listener = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            listener.setSoTimeout(100);
            var settings = new MonitoringProperties(60000, 0, 100, 500, 1, List.of(listener.getLocalPort()));
            var deadlines = Executors.newSingleThreadScheduledExecutor();
            try {
                var probe = new HttpHealthProbe(settings, new HealthTargetPolicy(settings), Clock.systemUTC(), deadlines);
                var target = new HealthCheckTarget(UUID.randomUUID(), UUID.randomUUID(),
                        "http://" + host + ":" + listener.getLocalPort(), "/health");
                var observation = probe.check(target);
                assertEquals(HealthStatus.UNKNOWN, observation.status());
                assertEquals("Target blocked by outbound HTTP policy.", observation.failureDetail());
                assertThrows(SocketTimeoutException.class, listener::accept);
            } finally {
                deadlines.shutdownNow();
            }
        }
    }
}

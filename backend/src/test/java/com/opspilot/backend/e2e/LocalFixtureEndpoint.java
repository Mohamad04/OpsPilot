package com.opspilot.backend.e2e;

import com.opspilot.backend.application.HealthTargetPolicy;
import com.opspilot.backend.config.MonitoringProperties;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.util.concurrent.atomic.AtomicInteger;

/** Test classpath only. No production bean, profile, controller or configuration switch. */
public final class LocalFixtureEndpoint implements AutoCloseable {
    public static final String BASE = "http://127.0.0.1:8765";
    public static final String PATH = "/health";
    private final HttpServer server;
    private final AtomicInteger status = new AtomicInteger(200);
    private final AtomicInteger requests = new AtomicInteger();

    public LocalFixtureEndpoint() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 8765), 0);
        server.createContext(PATH, exchange -> {
            boolean allowed = exchange.getRemoteAddress().getAddress().isLoopbackAddress()
                    && exchange.getRequestMethod().equals("GET")
                    && exchange.getRequestURI().toString().equals(PATH)
                    && "127.0.0.1:8765".equals(exchange.getRequestHeaders().getFirst("Host"));
            if (allowed) requests.incrementAndGet();
            exchange.sendResponseHeaders(allowed ? status.get() : 400, -1);
            exchange.close();
        });
        server.start();
    }

    public void respond(int code) {
        if (code != 200 && code != 503) throw new IllegalArgumentException("Only 200 and 503 are supported");
        status.set(code);
    }

    public int requests() { return requests.get(); }
    @Override public void close() { server.stop(0); }

    public static final class Policy extends HealthTargetPolicy {
        public Policy(MonitoringProperties properties) { super(properties); }

        @Override public Target validate(String baseUrl, String healthEndpoint) {
            // Compare the original strings: URI normalisation must not expand this allowlist.
            if (!BASE.equals(baseUrl) || !PATH.equals(healthEndpoint)) throw new BlockedTargetException();
            try {
                return new Target(URI.create(BASE + PATH), "127.0.0.1", 8765,
                        InetAddress.getByAddress(new byte[]{127, 0, 0, 1}));
            } catch (IOException impossible) { throw new IllegalStateException(impossible); }
        }
    }
}

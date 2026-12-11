package io.kestra.plugin.amis.apps.runtime;

import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;

/**
 * Per-account ceiling on ASYNC submissions, counted by each plugin instance on its own. An account that
 * exhausts it is refused before its request body is read and before any execution is created.
 */
final class AsyncSubmissionRate {
    private static final long NANOSECONDS_PER_MINUTE = 60_000_000_000L;
    private final int permitsPerMinute;
    private final LongSupplier clock;
    private final ConcurrentMap<String, Bucket> buckets = new ConcurrentHashMap<>();

    private final AtomicLong lastSweep;

    AsyncSubmissionRate(int permitsPerMinute) { this(permitsPerMinute, System::nanoTime); }

    AsyncSubmissionRate(int permitsPerMinute, LongSupplier clock) {
        if (permitsPerMinute < 1) throw new IllegalArgumentException("Permits per minute must be positive");
        this.permitsPerMinute = permitsPerMinute;
        this.clock = clock;
        this.lastSweep = new AtomicLong(clock.getAsLong());
    }

    /** Takes one permit for the account when its bucket holds a whole one; the bucket refills continuously. */
    boolean tryAcquire(String account) {
        sweepIdle();
        boolean[] allowed = new boolean[1];
        buckets.compute(account, (key, existing) -> {
            Bucket bucket = existing == null ? new Bucket() : existing;
            long now = clock.getAsLong();
            // One minute always refills a bucket to its ceiling, so a longer idle time counts as one minute. This
            // also keeps the product inside the range of a long: idle time times the ceiling overflows after a few
            // days, and the account would be refused as if it were far over its ceiling.
            long elapsed = Math.max(0L, Math.min(now - bucket.updated, NANOSECONDS_PER_MINUTE));
            bucket.tokens = bucket.started
                ? Math.min(permitsPerMinute, bucket.tokens + elapsed * permitsPerMinute / (double) NANOSECONDS_PER_MINUTE)
                : permitsPerMinute;
            bucket.updated = now;
            bucket.started = true;
            if (bucket.tokens >= 1) {
                bucket.tokens -= 1;
                allowed[0] = true;
            }
            return bucket;
        });
        return allowed[0];
    }

    // Sweep at most once per minute on request traffic. Compute under the same per-key lock as
    // acquisition so a bucket used by a concurrent request cannot be removed based on stale state.
    private void sweepIdle() {
        long now = clock.getAsLong();
        long previous = lastSweep.get();
        if (now - previous < NANOSECONDS_PER_MINUTE || !lastSweep.compareAndSet(previous, now)) return;
        for (String key : buckets.keySet()) {
            buckets.computeIfPresent(key, (ignored, bucket) ->
                now - bucket.updated >= NANOSECONDS_PER_MINUTE ? null : bucket);
        }
    }

    int trackedAccounts() { return buckets.size(); }

    private static final class Bucket {
        private double tokens;
        private long updated;
        private boolean started;
    }
}

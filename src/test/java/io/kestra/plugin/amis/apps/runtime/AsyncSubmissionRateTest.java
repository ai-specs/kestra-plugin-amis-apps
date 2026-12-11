package io.kestra.plugin.amis.apps.runtime;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

class AsyncSubmissionRateTest {
    private static final long MINUTE = 60_000_000_000L;

    @Test void anAccountSubmitsUpToItsCeilingPerMinuteAndThenRefillsContinuously() {
        var clock = new AtomicLong();
        var rate = new AsyncSubmissionRate(5, clock::get);
        for (int index = 0; index < 5; index++) assertTrue(rate.tryAcquire("ada"), "permit " + index);
        assertFalse(rate.tryAcquire("ada"), "the sixth submission inside the minute is refused");
        assertFalse(rate.tryAcquire("ada"));
        clock.set(MINUTE / 5);
        assertTrue(rate.tryAcquire("ada"), "one fifth of the window refills one permit");
        assertFalse(rate.tryAcquire("ada"));
        clock.addAndGet(MINUTE * 10);
        for (int index = 0; index < 5; index++) assertTrue(rate.tryAcquire("ada"), "refill " + index);
        assertFalse(rate.tryAcquire("ada"), "the bucket never holds more than the ceiling");
    }

    @Test void accountsAreCountedSeparatelyAndTheCeilingIsValidated() {
        var clock = new AtomicLong();
        var rate = new AsyncSubmissionRate(1, clock::get);
        assertTrue(rate.tryAcquire("ada"));
        assertFalse(rate.tryAcquire("ada"));
        assertTrue(rate.tryAcquire("grace"));
        assertFalse(rate.tryAcquire("grace"));
        assertThrows(IllegalArgumentException.class, () -> new AsyncSubmissionRate(0));
        assertThrows(IllegalArgumentException.class, () -> new AsyncSubmissionRate(-1, clock::get));
    }

    @Test void sweepsIdleAccountsWithoutRestoringAnActiveAccountsAllowance() {
        var clock = new AtomicLong();
        var rate = new AsyncSubmissionRate(1, clock::get);
        assertTrue(rate.tryAcquire("idle"));
        clock.set(MINUTE - 1);
        assertTrue(rate.tryAcquire("active"));
        clock.set(MINUTE);
        assertFalse(rate.tryAcquire("active"));
        assertEquals(1, rate.trackedAccounts());
        assertTrue(rate.tryAcquire("idle"));
        assertFalse(rate.tryAcquire("idle"));
        clock.set(2 * MINUTE);
        assertTrue(rate.tryAcquire("new-account"));
        assertEquals(1, rate.trackedAccounts(), "later sweeps must also reclaim previously active accounts");
    }

    @Test void anAccountThatStaysIdleForManyDaysSubmitsAgainWithOneFullAllowance() {
        // Idle time times the ceiling no longer fits a long: after 400 days with the default ceiling, after 11 days
        // with the largest one.
        for (var idle : List.of(Map.entry(300, TimeUnit.DAYS.toNanos(400)), Map.entry(10_000, TimeUnit.DAYS.toNanos(11)))) {
            var clock = new AtomicLong();
            int ceiling = idle.getKey();
            var rate = new AsyncSubmissionRate(ceiling, clock::get);
            assertTrue(rate.tryAcquire("ada"));
            clock.set(idle.getValue());
            int accepted = 0;
            while (rate.tryAcquire("ada")) accepted++;
            assertEquals(ceiling, accepted, "ceiling " + ceiling);
        }
    }
}

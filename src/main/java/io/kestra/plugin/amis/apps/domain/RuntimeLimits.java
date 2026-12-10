package io.kestra.plugin.amis.apps.domain;

/** Deployment limits an operator maintains; neither is waived for an account. */
public record RuntimeLimits(int maxSyncConcurrency, int maxAsyncSubmissionsPerMinute) {
    public static final int MAX_SYNC_CONCURRENCY = 32;
    public static final int DEFAULT_MAX_ASYNC_SUBMISSIONS_PER_MINUTE = 300;
    public static final int MAX_ASYNC_SUBMISSIONS_PER_MINUTE = 10_000;

    public RuntimeLimits {
        if (maxSyncConcurrency < 1 || maxSyncConcurrency > MAX_SYNC_CONCURRENCY) {
            throw new IllegalArgumentException("Deployment SYNC concurrency must be between 1 and 32");
        }
        if (maxAsyncSubmissionsPerMinute < 1 || maxAsyncSubmissionsPerMinute > MAX_ASYNC_SUBMISSIONS_PER_MINUTE) {
            throw new IllegalArgumentException("Deployment ASYNC submissions per minute and account must be between 1 and 10000");
        }
    }

    public RuntimeLimits(int maxSyncConcurrency) { this(maxSyncConcurrency, DEFAULT_MAX_ASYNC_SUBMISSIONS_PER_MINUTE); }
}

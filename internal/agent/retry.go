package agent

import (
	"context"
	"errors"
	"log"
	"math/rand/v2"
	"net"
	"strings"
	"time"

	"google.golang.org/genai"
)

const (
	maxRetries    = 3
	baseRetryWait = 1 * time.Second
)

// isRetryableError returns true for transient server-side errors that may
// resolve on a subsequent attempt (rate-limits, overload, temporary outages).
func isRetryableError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var apiErr genai.APIError
	if errors.As(err, &apiErr) && isRetryableHTTPCode(apiErr.Code) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return true
	}
	s := strings.ToLower(err.Error())
	for _, hint := range []string{
		"503",
		"429",
		"unavailable",
		"resource_exhausted",
		"high demand",
		"rate limit",
		"rate_limit",
		"temporarily",
		"overloaded",
		"capacity",
		"server error",
		"internal error",
	} {
		if strings.Contains(s, hint) {
			return true
		}
	}
	return false
}

func isRetryableHTTPCode(code int) bool {
	switch code {
	case 429, 500, 502, 503, 504:
		return true
	default:
		return false
	}
}

// retryBackoff sleeps for an exponential-backoff delay (with ±25 % jitter) or
// returns false immediately if ctx is done.
func retryBackoff(ctx context.Context, attempt int) bool {
	delay := baseRetryWait << uint(attempt) // 1s, 2s, 4s
	// Add jitter: ±25 %
	jitter := time.Duration(float64(delay) * (0.75 + rand.Float64()*0.5))
	select {
	case <-ctx.Done():
		return false
	case <-time.After(jitter):
		return true
	}
}

// withRetry calls fn up to maxRetries+1 times, retrying only on transient errors.
// It logs retries so operators can see backoff in action.
func withRetry[T any](ctx context.Context, label string, fn func() (T, error)) (T, error) {
	var zero T
	var lastErr error
	for attempt := 0; attempt <= maxRetries; attempt++ {
		result, err := fn()
		if err == nil {
			return result, nil
		}
		lastErr = err
		if !isRetryableError(err) {
			return zero, err
		}
		if attempt < maxRetries {
			log.Printf("%s: transient error (attempt %d/%d), retrying: %v", label, attempt+1, maxRetries, err)
			if !retryBackoff(ctx, attempt) {
				return zero, ctx.Err()
			}
		}
	}
	return zero, lastErr
}

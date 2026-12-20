'use strict';
// Token buckets for rate limiting (per connection and per IP address).

class TokenBucket {
  constructor(ratePerSec, burst) {
    this.rate = ratePerSec;
    this.burst = burst;
    this.tokens = burst;
    this.last = Date.now();
  }
  take(n = 1) {
    const now = Date.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens >= n) {
      this.tokens -= n;
      return true;
    }
    return false;
  }
}

class KeyedLimiter {
  constructor(ratePerSec, burst, maxKeys = 10000) {
    this.rate = ratePerSec;
    this.burst = burst;
    this.maxKeys = maxKeys;
    this.map = new Map();
  }
  take(key, n = 1) {
    let b = this.map.get(key);
    if (!b) {
      if (this.map.size >= this.maxKeys) {
        // drop the oldest entry
        this.map.delete(this.map.keys().next().value);
      }
      b = new TokenBucket(this.rate, this.burst);
      this.map.set(key, b);
    }
    return b.take(n);
  }
}

module.exports = { TokenBucket, KeyedLimiter };

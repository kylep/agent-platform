"""One logging setup for every backend process: keep the lines someone would act
on, and drop the ones that only say everything is still fine."""
import logging
import time

# Polled every few seconds; a success here is not news.
QUIET_PATHS = ("/healthz", "/api/external-chat/connector/")
REPEAT_SECONDS = 30.0


class QuietAccess(logging.Filter):
    """Drops uvicorn access lines for successful requests to QUIET_PATHS."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            _client, _method, path, _version, status = record.args
            return int(status) >= 400 or not path.startswith(QUIET_PATHS)
        except (TypeError, ValueError):
            return True


class Repeats(logging.Filter):
    """Lets each distinct message template through once per interval. When Kafka
    restarts, aiokafka otherwise logs the same few lines hundreds of times a
    second. The next line let through says how many were held back."""

    def __init__(self, interval: float = REPEAT_SECONDS, clock=time.monotonic):
        super().__init__()
        self._interval, self._clock = interval, clock
        self._seen: dict[tuple, list] = {}

    def filter(self, record: logging.LogRecord) -> bool:
        key = (record.name, record.levelno, str(record.msg))
        now = self._clock()
        last = self._seen.get(key)
        if last and now - last[0] < self._interval:
            last[1] += 1
            return False
        held = last[1] if last else 0
        if len(self._seen) > 500:  # templates built with f-strings are unbounded
            self._seen.clear()
        self._seen[key] = [now, 0]
        if held:
            record.msg, record.args = f"{record.getMessage()} ({held} similar lines held back)", None
        return True


class _KafkaRepeats(Repeats):
    def filter(self, record: logging.LogRecord) -> bool:
        return not record.name.startswith("aiokafka") or super().filter(record)


def configure() -> None:
    logging.basicConfig(level=logging.INFO)
    # On the handler, because a logger's filters don't see its children's records.
    for handler in logging.getLogger().handlers:
        handler.addFilter(_KafkaRepeats())
    logging.getLogger("aiokafka").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("uvicorn.access").addFilter(QuietAccess())

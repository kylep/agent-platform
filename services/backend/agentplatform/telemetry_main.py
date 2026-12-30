"""The telemetry service: Kafka in, New Relic out (see telemetry.py).

    python -m agentplatform.telemetry_main                      # run forever
    python -m agentplatform.telemetry_main --backfill-hours 40  # once, then exit
"""
import argparse
import asyncio
import logging
import os

from aiokafka import AIOKafkaConsumer

from agentplatform import logsetup
from agentplatform.config import get_settings
from agentplatform.db import make_engine, make_session_factory
from agentplatform.events import unwrap
from agentplatform.telemetry import TOPICS, NewRelic, Telemetry, kafka_lag

log = logging.getLogger("telemetry")
GAUGE_SECONDS = 60
HEALTH_SECONDS = 300


async def _gauges(telemetry: Telemetry) -> None:
    while True:
        try:
            await telemetry.sink.events([await telemetry.gauges()])
        except Exception:
            log.exception("could not read platform gauges")
        await asyncio.sleep(GAUGE_SECONDS)


async def _health(telemetry: Telemetry, bootstrap: str) -> None:
    """Slower facts. Each is read separately, so one failing hides only itself."""
    while True:
        for name, read in (("credentials", telemetry.credentials),
                           ("kafka lag", lambda: kafka_lag(bootstrap))):
            try:
                await telemetry.sink.events(await asyncio.wait_for(read(), 60))
            except Exception:
                log.exception("could not read %s", name)
        await asyncio.sleep(HEALTH_SECONDS)


async def main(backfill_hours: int = 0) -> None:
    logsetup.configure()
    settings = get_settings()
    engine = make_engine(settings.db_url)
    sink = NewRelic(os.environ["NEW_RELIC_LICENSE_KEY"], os.environ["NEW_RELIC_ACCOUNT_ID"])
    telemetry = Telemetry(make_session_factory(engine), sink)
    try:
        if backfill_hours:
            log.info("backfilled %d runs", await telemetry.backfill(backfill_hours))
            return
        await _consume(settings, telemetry)
    finally:
        await sink.close()
        await engine.dispose()


async def _consume(settings, telemetry: Telemetry) -> None:
    consumer = AIOKafkaConsumer(
        *TOPICS, bootstrap_servers=settings.kafka_bootstrap,
        group_id="telemetry", enable_auto_commit=False, max_poll_interval_ms=900_000)
    await consumer.start()
    tasks = [asyncio.create_task(_gauges(telemetry)),
             asyncio.create_task(_health(telemetry, settings.kafka_bootstrap))]
    try:
        async for msg in consumer:
            # Not consume_forever: a telemetry failure must never add to the
            # dead-letter topic, which is a to-do list for people.
            try:
                envelope, data = unwrap(msg.value)
                await telemetry.handle(msg.topic, envelope, data)
            except Exception:
                log.exception("could not export a message from %s", msg.topic)
            await consumer.commit()
    finally:
        for task in tasks:
            task.cancel()
        await consumer.stop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--backfill-hours", type=int, default=0)
    asyncio.run(main(parser.parse_args().backfill_hours))

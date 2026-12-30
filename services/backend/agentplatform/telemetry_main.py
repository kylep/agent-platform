"""The telemetry service: Kafka in, New Relic out (see telemetry.py).

    python -m agentplatform.telemetry_main                      # run forever
    python -m agentplatform.telemetry_main --backfill-hours 40  # once, then exit
"""
import argparse
import asyncio
import logging
import os

from aiokafka import AIOKafkaConsumer

from agentplatform.config import get_settings
from agentplatform.db import make_engine, make_session_factory
from agentplatform.events import unwrap
from agentplatform.telemetry import TOPICS, NewRelic, Telemetry

log = logging.getLogger("telemetry")
GAUGE_SECONDS = 60


async def _gauges(telemetry: Telemetry) -> None:
    while True:
        try:
            await telemetry.sink.events([await telemetry.gauges()])
        except Exception:
            log.exception("could not read platform gauges")
        await asyncio.sleep(GAUGE_SECONDS)


async def main(backfill_hours: int = 0) -> None:
    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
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
    gauges = asyncio.create_task(_gauges(telemetry))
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
        gauges.cancel()
        await consumer.stop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--backfill-hours", type=int, default=0)
    asyncio.run(main(parser.parse_args().backfill_hours))

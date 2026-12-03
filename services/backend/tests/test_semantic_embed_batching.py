import asyncio
from agentplatform import semantic_memory as sm


def test_long_note_is_embedded_in_small_batches(monkeypatch):
    sizes = []

    async def fake(settings, inputs):
        sizes.append(len(inputs))
        return [[0.0]] * len(inputs)
    monkeypatch.setattr(sm, 'embed', fake)
    out = asyncio.run(sm.embed_all(None, ['x'] * 15))
    assert len(out) == 15 and max(sizes) <= sm.EMBED_BATCH and len(sizes) == 4

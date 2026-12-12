#include "SurgeSynthesizer.h"
#include "HeadlessPluginLayerProxy.h"

#include <emscripten/emscripten.h>

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>

namespace
{
HeadlessPluginLayerProxy *layer = nullptr;
SurgeSynthesizer *synth = nullptr;
float synthSampleRate = 48000.0f;

bool hasMagic(const uint8_t *data, size_t size, size_t offset, const char magic[5])
{
    return data && offset <= size && size - offset >= 4 &&
           std::memcmp(data + offset, magic, 4) == 0;
}

uint32_t readU32BE(const uint8_t *data)
{
    return (static_cast<uint32_t>(data[0]) << 24) |
           (static_cast<uint32_t>(data[1]) << 16) |
           (static_cast<uint32_t>(data[2]) << 8) | static_cast<uint32_t>(data[3]);
}

uint32_t readU32LE(const uint8_t *data)
{
    return static_cast<uint32_t>(data[0]) | (static_cast<uint32_t>(data[1]) << 8) |
           (static_cast<uint32_t>(data[2]) << 16) |
           (static_cast<uint32_t>(data[3]) << 24);
}

// Surge's raw patch chunk is a 32-byte header ("sub3", little-endian XML
// length, and six little-endian wavetable lengths), followed by XML and any
// embedded wavetable payloads. The outer 60-byte FXP header is not accepted by
// SurgeSynthesizer::loadRaw.
bool validSub3Chunk(const uint8_t *data, size_t size)
{
    constexpr size_t patchHeaderSize = 32;
    if (!hasMagic(data, size, 0, "sub3") || size < patchHeaderSize)
        return false;

    const uint32_t xmlSize = readU32LE(data + 4);
    if (xmlSize == 0)
        return false;

    uint64_t requiredSize = patchHeaderSize + static_cast<uint64_t>(xmlSize);
    for (size_t i = 0; i < 6; ++i)
        requiredSize += readU32LE(data + 8 + i * sizeof(uint32_t));

    // Permit future trailing chunk fields, but never a truncated XML document
    // or embedded wavetable payload.
    return requiredSize <= size;
}

void destroySynth()
{
    delete synth;
    synth = nullptr;
    delete layer;
    layer = nullptr;
}
} // namespace

extern "C"
{

EMSCRIPTEN_KEEPALIVE
int init_synth(float sampleRate)
{
    destroySynth();
    if (!std::isfinite(sampleRate) || sampleRate < 8000.0f || sampleRate > 768000.0f)
        return 0;

    try
    {
        layer = new (std::nothrow) HeadlessPluginLayerProxy();
        if (!layer)
            return 0;

        synth = new SurgeSynthesizer(layer, "/usr/share/surge-xt");
        synth->setSamplerate(sampleRate);
        synth->time_data.tempo = 120.0;
        synth->time_data.ppqPos = 0.0;
        synthSampleRate = sampleRate;
        return 1;
    }
    catch (...)
    {
        destroySynth();
        return 0;
    }
}

EMSCRIPTEN_KEEPALIVE
void destroy_synth()
{
    destroySynth();
}

EMSCRIPTEN_KEEPALIVE
void all_notes_off()
{
    if (!synth)
        return;

    // Release held keys/controllers as well as immediately clearing sounding
    // voices. Reset the fade state so a later PLAY is not faded out by an old
    // all-sound-off request. The worklet also emits digital silence on STOP.
    synth->allNotesOff();
    synth->allSoundOff();
    synth->stopSound();
    synth->approachingAllSoundOff = false;
    synth->masterfade = 1.0f;
}

EMSCRIPTEN_KEEPALIVE
int load_fxp(const uint8_t *data, int size)
{
    if (!synth || !data || size <= 0)
        return 0;

    const size_t inputSize = static_cast<size_t>(size);
    const uint8_t *rawChunk = nullptr;
    size_t rawChunkSize = 0;

    if (hasMagic(data, inputSize, 0, "CcnK"))
    {
        constexpr size_t fxpHeaderSize = 60;
        if (inputSize < fxpHeaderSize || !hasMagic(data, inputSize, 8, "FPCh") ||
            !hasMagic(data, inputSize, 16, "cjs3"))
            return 0;

        const uint32_t declaredChunkSize = readU32BE(data + 56);
        if (declaredChunkSize != inputSize - fxpHeaderSize)
            return 0;

        // This offset is intentional: loadRaw expects the sub3 chunk beginning
        // at byte 60, not the full Steinberg FXP container.
        rawChunk = data + fxpHeaderSize;
        rawChunkSize = declaredChunkSize;
    }
    else if (hasMagic(data, inputSize, 0, "sub3"))
    {
        rawChunk = data;
        rawChunkSize = inputSize;
    }
    else
    {
        return 0;
    }

    if (!validSub3Chunk(rawChunk, rawChunkSize) || rawChunkSize > static_cast<size_t>(size))
        return 0;

    try
    {
        all_notes_off();
        synth->loadRaw(rawChunk, static_cast<int>(rawChunkSize), false);

        // Flush initial control-rate setup and parameter smoothing. The output
        // from this block is intentionally discarded by the bridge.
        synth->process();
        return 1;
    }
    catch (...)
    {
        // Do not let a malformed patch unwind through the C ABI into Wasm.
        return 0;
    }
}

EMSCRIPTEN_KEEPALIVE
void send_midi(uint8_t status, uint8_t data1, uint8_t data2)
{
    if (!synth || data1 > 127 || data2 > 127)
        return;

    const uint8_t messageType = status & 0xf0;
    const uint8_t channel = status & 0x0f;

    if (messageType == 0x90 && data2 > 0)
        synth->playNote(channel, data1, data2, 0);
    else if (messageType == 0x80 || (messageType == 0x90 && data2 == 0))
        synth->releaseNote(channel, data1, data2);
    else if (messageType == 0xb0)
        synth->channelController(channel, data1, data2);
    else if (messageType == 0xe0)
        synth->pitchBend(channel, static_cast<int>(data1 | (data2 << 7)));
}

EMSCRIPTEN_KEEPALIVE
void process_block(float *outLeft, float *outRight, int numFrames)
{
    if (!outLeft || !outRight || numFrames <= 0)
        return;

    if (!synth)
    {
        std::memset(outLeft, 0, static_cast<size_t>(numFrames) * sizeof(float));
        std::memset(outRight, 0, static_cast<size_t>(numFrames) * sizeof(float));
        return;
    }

    int offset = 0;
    while (offset + BLOCK_SIZE <= numFrames)
    {
        synth->time_data.ppqPos +=
            (static_cast<double>(BLOCK_SIZE) / synthSampleRate) * (synth->time_data.tempo / 60.0);
        synth->process();
        std::memcpy(outLeft + offset, synth->output[0], BLOCK_SIZE * sizeof(float));
        std::memcpy(outRight + offset, synth->output[1], BLOCK_SIZE * sizeof(float));
        offset += BLOCK_SIZE;
    }

    // Surge renders its native fixed-size blocks. Never copy beyond either the
    // caller's buffers or synth->output if a malformed call is not divisible by
    // BLOCK_SIZE; the worklet itself always requests 32-frame blocks.
    for (int i = offset; i < numFrames; ++i)
    {
        outLeft[i] = 0.0f;
        outRight[i] = 0.0f;
    }
}

} // extern "C"

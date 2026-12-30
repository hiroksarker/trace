# tinyasr, for the browser

`tinyasr.wasm` turns speech into text on the person's own device. It is [tinyasr](https://github.com/dkaraush/tinyasr) by its
contributors, under the [Apache License 2.0](LICENSE), built without changes from commit
`c2e03f26442ab2e4b9e14c3919a85eede2f86d84` with Rust 1.100.1:

```sh
git clone https://github.com/dkaraush/tinyasr && cd tinyasr
git checkout c2e03f26442ab2e4b9e14c3919a85eede2f86d84
rustup target add wasm32-unknown-unknown
cd web/wasm
RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$HOME=. --remap-path-prefix=$(cd ../.. && pwd)=tinyasr" \
  cargo build --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/tinyasr_web.wasm …/apps/web/src/speech/vendor/tinyasr.wasm
```

The voice models come from the same commit and are listed in `apps/api/src/speech/catalog.ts`. Change the two together. They include
[Silero VAD](https://github.com/snakers4/silero-vad) (MIT), which tells speech from silence.

SHELL := /bin/zsh

.PHONY: build build-live-dev build-dev-package build-release verify verify-live-dev verify-dev-package verify-release-pipeline clean

build:
	./scripts/build.sh "$(OUT_DIR)"

build-live-dev:
	CORTEX_CALL_AUDIO_LIVE_IO=1 ./scripts/build.sh "$(OUT_DIR)"

build-dev-package:
	./scripts/build-dev-package.sh "$(PKG_PATH)"

build-release:
	./scripts/build-release.sh

verify:
	./scripts/verify.sh

verify-live-dev:
	CORTEX_CALL_AUDIO_VERIFY_LIVE=1 ./scripts/verify.sh

verify-dev-package:
	./scripts/verify-dev-package.sh

verify-release-pipeline:
	./scripts/verify-release-pipeline.sh

clean:
	rm -rf build

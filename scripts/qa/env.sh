# env.sh : source me. Node 22 + Android platform-tools on PATH, cd into the QA checkout.
export NVM_DIR=$HOME/.nvm; [ -s $NVM_DIR/nvm.sh ] && . $NVM_DIR/nvm.sh >/dev/null && nvm use 22 >/dev/null
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk} npm_config_store_dir=${npm_config_store_dir:-$HOME/.local/share/pnpm/store}
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
export QA_REPO=${QA_REPO:-$HOME/bolusi-qa} H=${QA_HELPERS:-$HOME/qa-helpers} APP=com.bolusi.app
cd $QA_REPO

// Config plugin: room for Gradle to finish a release build.
//
// A release build runs Android lint on every native module, and lint loads each module's classes
// into the Gradle daemon. With the template's 512 MB of class space the daemon ran out
// (OutOfMemoryError: Metaspace) part way through and the build hung instead of failing. The daemon
// gets 4 GB of heap and 1 GB of class space.
//
// No relative `.ts` imports, for the reason given in withHarnessActivity.ts.
import { withGradleProperties, type ConfigPlugin } from 'expo/config-plugins';

export const GRADLE_JVM_ARGS =
  '-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+HeapDumpOnOutOfMemoryError';

const withGradleMemory: ConfigPlugin = (config) =>
  withGradleProperties(config, (mod) => {
    const items = mod.modResults.filter(
      (item) => !(item.type === 'property' && item.key === 'org.gradle.jvmargs'),
    );
    items.push({ type: 'property', key: 'org.gradle.jvmargs', value: GRADLE_JVM_ARGS });
    mod.modResults = items;
    return mod;
  });

export default withGradleMemory;

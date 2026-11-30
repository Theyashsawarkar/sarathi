import { AppRegistry } from "react-native";
import { syncTask } from "./src/core/headless";

// The widgets' taps and the hourly upload wake this without opening the app.
AppRegistry.registerHeadlessTask("SarathiSync", () => syncTask);

import "expo-router/entry";

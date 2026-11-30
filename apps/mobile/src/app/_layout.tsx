import {
  NotoSerifDevanagari_400Regular,
  NotoSerifDevanagari_600SemiBold,
  useFonts,
} from "@expo-google-fonts/noto-serif-devanagari";
import { Stack, usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect } from "react";
import { AppState, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { native } from "../../modules/sarathi-phone";
import { flush, refreshToday, startSync } from "../core/sync";
import { uploadHealth, uploadUsage } from "../core/upload";
import { TabBar } from "../ui/nav";
import { TalkButton, TalkHost } from "../ui/talk";
import { useTheme } from "../ui/theme";

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const TABS = new Set(["/", "/sandhya", "/samvada", "/artha", "/plan"]);

function onOpen() {
  startSync();
  void flush();
  void refreshToday().catch(() => {});
  uploadUsage();
  void uploadHealth().catch(() => {});
}

export default function Root() {
  const t = useTheme();
  const path = usePathname();
  const [ready] = useFonts({ NotoSerifDevanagari_400Regular, NotoSerifDevanagari_600SemiBold });
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(t.page).catch(() => {});
  }, [t.page]);
  useEffect(() => {
    try {
      onOpen();
      native?.scheduleSync();
    } catch {
      // without ekatva or the native side Sārathi still opens on what it kept
    }
    const sub = AppState.addEventListener("change", (s) => s === "active" && onOpen());
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: t.page }} />;
  const tabs = TABS.has(path);
  return (
    <SafeAreaProvider>
      <View style={{ flex: 1, backgroundColor: t.page }}>
        <StatusBar style={t.dark ? "light" : "dark"} />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: t.page },
            animation: "fade",
          }}
        >
          <Stack.Screen name="index" options={{ animation: "none" }} />
          <Stack.Screen name="sandhya" options={{ animation: "none" }} />
          <Stack.Screen name="samvada" options={{ animation: "none" }} />
          <Stack.Screen name="artha" options={{ animation: "none" }} />
          <Stack.Screen name="plan" options={{ animation: "none" }} />
          <Stack.Screen name="progress" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="rest" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="settings" options={{ animation: "slide_from_right" }} />
          <Stack.Screen name="about" options={{ animation: "slide_from_right" }} />
        </Stack>
        {tabs ? <TabBar /> : <TalkButton float size={58} />}
        <TalkHost />
      </View>
    </SafeAreaProvider>
  );
}

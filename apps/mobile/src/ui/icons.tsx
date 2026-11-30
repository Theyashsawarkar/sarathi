/** Line icons (one stroke weight, round caps), drawn here so they stay sharp at any size. */
import Svg, { Circle, Path } from "react-native-svg";

export type IconName =
  | "wheel"
  | "moon"
  | "mic"
  | "rupee"
  | "flag"
  | "chart"
  | "gear"
  | "check"
  | "x"
  | "back"
  | "send"
  | "timer"
  | "info"
  | "undo";

export function Icon({ name, size = 22, color }: { name: IconName; size?: number; color: string }) {
  const p = {
    stroke: color,
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    fill: "none",
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "wheel" ? (
        <>
          <Circle cx={12} cy={12} r={9} {...p} />
          <Circle cx={12} cy={12} r={2} {...p} />
          <Path
            d="M12 3v7M12 14v7M3 12h7M14 12h7M5.6 5.6l5 5M13.4 13.4l5 5M18.4 5.6l-5 5M10.6 13.4l-5 5"
            {...p}
          />
        </>
      ) : name === "moon" ? (
        <Path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" {...p} />
      ) : name === "mic" ? (
        <>
          <Path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z" {...p} />
          <Path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" {...p} />
        </>
      ) : name === "rupee" ? (
        <Path d="M7 4h10M7 8.5h10M7 4h3.5a4.5 4.5 0 0 1 0 9H7l8 7" {...p} />
      ) : name === "flag" ? (
        <Path d="M5 21V4M5 4h11l-2 4 2 4H5" {...p} />
      ) : name === "chart" ? (
        <Path d="M4 20h16M7 16v-4M12 16V7M17 16v-6" {...p} />
      ) : name === "gear" ? (
        <>
          <Circle cx={12} cy={12} r={3} {...p} />
          <Path
            d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"
            {...p}
          />
        </>
      ) : name === "check" ? (
        <Path d="M5 12.5l4.5 4.5L19 7.5" {...p} />
      ) : name === "x" ? (
        <Path d="M6 6l12 12M18 6L6 18" {...p} />
      ) : name === "back" ? (
        <Path d="M15 5l-7 7 7 7" {...p} />
      ) : name === "send" ? (
        <Path d="M4 12l16-8-6 16-2.5-6.5L4 12z" {...p} />
      ) : name === "timer" ? (
        <>
          <Circle cx={12} cy={13} r={8} {...p} />
          <Path d="M12 9v4l2.5 2.5M9.5 2.5h5" {...p} />
        </>
      ) : name === "undo" ? (
        <Path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 0 12" {...p} />
      ) : (
        <>
          <Circle cx={12} cy={12} r={9} {...p} />
          <Path d="M12 11v6M12 7.5v.5" {...p} />
        </>
      )}
    </Svg>
  );
}

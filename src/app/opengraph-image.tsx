import { ImageResponse } from "next/og";

export const alt = "Better OTU — Ontario Tech University Student Portal";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          background:
            "linear-gradient(135deg, #090d16 0%, #0d1f3c 55%, #003c71 100%)",
          color: "#f8fafc",
          fontFamily: "sans-serif",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "16px",
          }}
        >
          <div
            style={{
              width: "18px",
              height: "18px",
              borderRadius: "9999px",
              background: "#38bdf8",
            }}
          />
          <span
            style={{
              fontSize: "24px",
              fontWeight: 700,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#7dd3fc",
            }}
          >
            Ontario Tech University &bull; Student Portal
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "960px",
          }}
        >
          <div
            style={{
              fontSize: "78px",
              fontWeight: 800,
              letterSpacing: "-0.03em",
              lineHeight: 1.05,
              color: "#ffffff",
            }}
          >
            Better OTU
          </div>
          <div
            style={{
              fontSize: "30px",
              lineHeight: 1.35,
              color: "#cbd5e1",
            }}
          >
            Plan multi-year degrees, build conflict-free timetables, and find
            open campus rooms in real time.
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "18px",
          }}
        >
          {["Degree Planner", "Course Schedules", "Live Campus Map"].map(
            (pill) => (
              <div
                key={pill}
                style={{
                  padding: "12px 24px",
                  borderRadius: "9999px",
                  border: "1px solid rgba(125, 211, 252, 0.35)",
                  background: "rgba(15, 23, 42, 0.55)",
                  fontSize: "22px",
                  fontWeight: 600,
                  color: "#e0f2fe",
                }}
              >
                {pill}
              </div>
            ),
          )}
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}

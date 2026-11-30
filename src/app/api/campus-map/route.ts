import { NextResponse, connection } from "next/server";
import { getCampusMapData } from "@/lib/queries";

export async function GET(request: Request) {
  await connection();
  try {
    const { searchParams } = new URL(request.url);
    const floor = searchParams.get("floor") || undefined;
    const building = searchParams.get("building") || undefined;

    if (!floor && !building) {
      return NextResponse.redirect(
        new URL("/api/geodata/campus-map", request.url),
        307,
      );
    }

    const data = await getCampusMapData(floor, building);

    return NextResponse.json(data, {
      headers: {
        "Cache-Control":
          "public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800",
      },
    });
  } catch (error) {
    console.error("Failed to load campus map data:", error);
    return NextResponse.json(
      { error: "Failed to load campus map data" },
      { status: 500 }
    );
  }
}

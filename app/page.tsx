import type { Metadata } from "next";
import { getPublicDb } from "@/lib/mongo";
import { galleryImageUrl } from "@/lib/gallery";
import { siteOrigin, venueAddress } from "@/lib/site";
import type { GalleryPhoto } from "@/lib/server/types";
import { DIRECTIONS_URL, PHONE_E164 } from "@/lib/venue";
import type { StoryPhoto } from "@/components/landing/GlobeStory";
import { VrStory } from "@/components/vr/VrStory";

const origin = siteOrigin();

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Creamy Castle | Games & Treats in Ogidi",
  description: "Visit Creamy Castle in Ogidi for games for kids and teens, treats and member rewards. See venue photos, opening hours, phone number and directions.",
  alternates: origin ? { canonical: origin } : undefined,
  openGraph: origin ? {
    title: "Creamy Castle | Games & Treats in Ogidi",
    description: "Explore games and treats at Creamy Castle in Ogidi. See the venue and plan your visit.",
    url: origin,
    siteName: "Creamy Castle",
    type: "website",
    images: [{ url: `${origin}/img/cc-bg-desktop.png`, alt: "Illustration of a colourful family play venue" }],
  } : undefined,
  twitter: { card: "summary_large_image" },
};

async function publishedPhotos(): Promise<GalleryPhoto[]> {
  try {
    const db = await getPublicDb();
    return await db.collection<GalleryPhoto>("gallery").find({ published: true }).sort({ createdAt: -1 }).limit(40).toArray();
  } catch {
    // The public page stays available if the database is temporarily down.
    return [];
  }
}

export default async function LandingPage() {
  const photos = await publishedPhotos();
  const address = venueAddress();
  const storyPhotos: StoryPhoto[] = photos.slice(0, 6).map((photo) => ({
    id: String(photo._id),
    src: galleryImageUrl(photo.url, 640),
    srcSet: `${galleryImageUrl(photo.url, 400)} 400w, ${galleryImageUrl(photo.url, 800)} 800w`,
    full: photo.url,
    alt: photo.alt,
  }));
  const structuredData = origin ? {
    "@context": "https://schema.org",
    "@type": address ? "LocalBusiness" : "Organization",
    name: "Creamy Castle",
    url: origin,
    telephone: PHONE_E164,
    sameAs: [DIRECTIONS_URL],
    ...(address ? {
      address: {
        "@type": "PostalAddress",
        ...(address.street ? { streetAddress: address.street } : {}),
        addressLocality: address.city,
        ...(address.region ? { addressRegion: address.region } : {}),
        addressCountry: address.country,
      },
      geo: { "@type": "GeoCoordinates", latitude: 6.1530455, longitude: 6.8707098 },
      hasMap: DIRECTIONS_URL,
      openingHoursSpecification: [
        { "@type": "OpeningHoursSpecification", dayOfWeek: ["Tuesday", "Wednesday", "Thursday"], opens: "08:00", closes: "17:00" },
        { "@type": "OpeningHoursSpecification", dayOfWeek: ["Friday", "Saturday", "Sunday"], opens: "08:00", closes: "19:00" },
      ],
      ...(photos.length ? { image: photos.map((photo) => photo.url) } : {}),
    } : {}),
  } : null;

  return (
    <>
      {structuredData && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, "\\u003c") }} />}
      <VrStory photos={storyPhotos} place={[address.street, address.city, address.region].filter(Boolean).join(", ")} />
    </>
  );
}

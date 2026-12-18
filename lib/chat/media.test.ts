import { describe, expect, it } from "vitest"
import { attachesPicture, companyPictureUrl, isCompanyPicture, webMedia } from "./media"

describe("webMedia", () => {
  it("knows pictures and videos by their address", () => {
    expect(webMedia("https://example.com/a/cat.JPG?x=1")).toEqual({ kind: "picture", url: "https://example.com/a/cat.JPG?x=1", host: "example.com" })
    expect(webMedia("https://cdn.example.com/v.mp4")?.kind).toBe("video")
  })

  it("plays YouTube through the no-cookie player, from every address shape", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=10",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
    ]) {
      const m = webMedia(url)
      expect(m?.kind, url).toBe("youtube")
      expect(m && "embed" in m ? m.embed : "").toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
    }
  })

  it("is nothing for a page, a bad video id or another scheme", () => {
    for (const url of ["https://example.com/about", "https://youtube.com/watch?v=bad\"id", "javascript:alert(1)//x.png", "file:///tmp/a.png", "not a url"]) {
      expect(webMedia(url), url).toBeNull()
    }
  })
})

describe("isCompanyPicture", () => {
  it("is a picture's place in the company, never a web, absolute or climbing path", () => {
    expect(isCompanyPicture("state/uploads/a.png")).toBe(true)
    for (const p of ["https://x.com/a.png", "/etc/a.png", "../a.png", "state/../../a.png", "data:image/png;base64,AA.png", "notes/a.svg"]) {
      expect(isCompanyPicture(p), p).toBe(false)
    }
  })

  it("is fetched from the company's own picture address", () => {
    expect(companyPictureUrl("my co", "state/uploads/a b.png")).toBe("/api/chat/my%20co/picture?path=state%2Fuploads%2Fa%20b.png")
  })
})

describe("attachesPicture", () => {
  it("is true only for an Attached: line naming a picture", () => {
    expect(attachesPicture("look at this\nAttached: state/uploads/a.png")).toBe(true)
    expect(attachesPicture("Attached: state/uploads/notes.pdf")).toBe(false)
    expect(attachesPicture("I attached: state/uploads/a.png yesterday")).toBe(false)
  })
})

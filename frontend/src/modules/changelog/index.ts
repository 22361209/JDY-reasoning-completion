import { asyncPage } from "../../app/asyncPage"

export { default as ReleaseNotesEntry } from "./ReleaseNotesEntry.vue"
export const ReleaseNotesPage = asyncPage(() => import("./ReleaseNotesPage.vue"))

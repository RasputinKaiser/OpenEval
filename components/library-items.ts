import { browserList } from "./browser-list";
import { z } from "zod";
const key = "openeval.research.collections.v1";
const schema = z
  .array(
    z.object({
      folder: z.string().min(1).max(80),
      href: z
        .string()
        .max(14000)
        .regex(
          /^\/(?:passages(?:\/read)?#|investigate#|inventions#|chronicle#|lab#|atlas#|studio#|research#|collection\/session\?)/,
        ),
      title: z.string().min(1).max(240),
      note: z.string().max(2400),
      at: z.number().positive(),
    }),
  )
  .max(1200);
export type Entry = z.infer<typeof schema>[number];
export const notebookItems = browserList(
  key,
  schema.parse,
  "research-change",
  (rows) => new Set(rows.map((x) => x.href)),
);
export const {
  read: readItems,
  write: writeItems,
  useRows: useItems,
} = notebookItems;

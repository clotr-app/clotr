- When Claude searches inside a file named like `secrets.ts`, Guard now checks the file's text first, as it does when
  Claude reads it. A real key in there could show up in the search results before. In a file over 256 KiB, Guard checks
  the first 256 KiB and a note says the rest wasn't checked. If the file only looks like a service account file, Guard
  asks before the search. On one Windows PC, searching a small file this way took about 0.68 seconds, much like the
  0.66 seconds a plain read of it takes.

# AC-21: what to record and sign

SDD 8.4 asks for three things: the test run, a recorded demo, and your signature. They go at the end of [e2e/AC-21.md](../../e2e/AC-21.md).

1. **Test run.** Already made by GitHub on every change: the check "Demo (chromium)", 88 tests. For the release, run it in three browsers: GitHub → Actions → CI → Run workflow. Write the date, the result and the link.
2. **Recording.** The video <https://youtu.be/lIsLhDI3NMA> shows the MVP. Watch it with [the checklist](../../e2e/AC-21.md) and tick every use case you see. If one is missing, record your screen with `pnpm dev:demo`:
   - as `sara.m`: network (UC-03), forecast (UC-04), make a plan (UC-05), move a stop and change a quantity (UC-06), refuse and approve (UC-07), history (UC-08), a station (UC-11);
   - as `karim.b`: resources (UC-02), trips of 01 Nov (UC-10);
   - as `nadia.a`: a new user (UC-09);
   - each login is UC-01.
3. **Sign.** Fill in the three lines "Test run", "Demo recording" and "Signed". Only you can do this: nobody has signed yet.

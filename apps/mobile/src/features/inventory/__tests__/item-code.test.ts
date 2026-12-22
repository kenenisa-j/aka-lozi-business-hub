import { generateItemCode } from "@/features/inventory/item-code";

describe("generateItemCode", () => {
  it("has a readable fixed shape", () => {
    expect(generateItemCode(1_800_000_000_000, () => 0)).toMatch(/^ITM-[0-9A-Z]{4}-[A-Z2-9]{4}$/);
  });
  it("differs between calls", () => {
    const codes = new Set(Array.from({ length: 200 }, () => generateItemCode()));
    expect(codes.size).toBeGreaterThan(190);
  });
  it("never uses look-alike characters", () => {
    for (let i = 0; i < 100; i += 1) expect(generateItemCode().split("-")[2]).not.toMatch(/[01OI]/);
  });
});

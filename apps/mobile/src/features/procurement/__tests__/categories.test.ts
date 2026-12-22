import { categoryName, parseItemCategories } from "@/features/procurement/categories";

describe("item categories", () => {
  it("reads the business's list and skips broken rows", () => {
    const list = parseItemCategories({
      categories: [
        { id: "1", key: "peanuts", name: "Peanuts", isActive: true },
        { id: "2", key: "cooking_oil", name: "Cooking oil", isActive: false },
        { nope: true },
      ],
    });
    expect(list.map((c) => c.key)).toEqual(["peanuts", "cooking_oil"]);
    expect(list[1]?.isActive).toBe(false);
  });

  it("rejects an unexpected response", () => {
    expect(() => parseItemCategories({})).toThrow();
  });

  it("names a category from the list, the defaults, or its key", () => {
    const list = parseItemCategories({ categories: [{ id: "1", key: "cooking_oil", name: "Cooking Oil (5L)", isActive: true }] });
    expect(categoryName("cooking_oil", list)).toBe("Cooking Oil (5L)");
    expect(categoryName("jars_and_lids")).toBe("Jars & lids");
    expect(categoryName("dried_chilli")).toBe("Dried chilli");
  });
});

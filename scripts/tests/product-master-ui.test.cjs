const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { load, setup, find, event } = require("./form-test-harness.cjs");
const options = [
  {
    id: "11111111-1111-4111-8111-111111111111",
    name: "Synthetic component",
    presentation: "250 ml",
    commercialListing: {
      publicId: "synthetic-component",
      publication: "published",
    },
  },
];
function editor() {
  return load("apps/web/src/components/inventory/product-master-form.tsx", {
    "@/hooks/use-inventory": {
      useProductComponentOptions: () => ({ data: options }),
    },
  }).ProductMasterForm;
}
const field = (tree, label) =>
  find(tree, (n) => n.props.label === label).props.children;
const shop = {
  publicId: "ref-synthetic",
  category: "shampoocapilar",
  contents: ["Synthetic"],
  usage: "Synthetic usage",
  cautions: ["Synthetic care"],
  reviewNote: "Synthetic pending",
  width: 533,
  height: 800,
  gallery: [
    {
      src: "/products/catalog-216-0-detail.webp",
      label: "Synthetic front",
      width: 1067,
      height: 1600,
    },
  ],
  publication: "draft",
  featured: false,
  sortOrder: 2,
  sourceKey: "private-source",
  productId: "internal-id",
  inventoryState: "uninitialized",
  priceState: "pending",
};
const product = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Synthetic master",
  sku: "SYNTHETIC",
  description: "Current user description",
  presentation: "250 ml",
  imageUrl: "/products/catalog-216-0.webp",
  kind: "product",
  version: 5,
  isMedicine: false,
  requiresPrescription: false,
  minStockAlert: 5,
  commercialListing: shop,
  kitComponents: [],
};
test("central product form creates a bare Product without initializing or sending any stock", async () => {
  let submitted;
  const v = setup(editor(), {
    onSubmit: async (d) => {
      submitted = d;
    },
  });
  field(v.tree, "Nombre").props.onChange({
    target: { value: "Synthetic new product" },
  });
  const tree = v.rerender();
  await find(tree, (n) => n.type === "form").props.onSubmit(event);
  assert.equal(submitted.name, "Synthetic new product");
  assert.equal(submitted.storefront, undefined);
  assert(!("initialStock" in submitted));
  assert(!("stockBalance" in submitted));
});
test("one form saves master fields with the Tienda extension and excludes internal profile metadata", async () => {
  let submitted;
  const v = setup(editor(), {
    defaultValues: product,
    onSubmit: async (d) => {
      submitted = d;
    },
  });
  assert.equal(field(v.tree, "Nombre").props.value, product.name);
  field(v.tree, "Descripción").props.onChange({
    target: { value: "Synthetic central description" },
  });
  await find(v.rerender(), (n) => n.type === "form").props.onSubmit(event);
  assert.equal(submitted.description, "Synthetic central description");
  assert.equal(submitted.version, 5);
  assert.equal(submitted.storefront.publicId, shop.publicId);
  assert.deepEqual(submitted.storefront.gallery, shop.gallery);
  assert.equal(submitted.storefront.priceState, "pending");
  assert.equal(submitted.storefront.inventoryState, "uninitialized");
  for (const key of [
    "productId",
    "sourceKey",
    "sourceHash",
    "name",
    "sku",
    "description",
    "image",
    "kind",
    "version",
  ])
    assert(!(key in submitted.storefront), key);
});
test("virtual-kit editor sends canonical Product component identities and no stock or payment fields", async () => {
  let submitted;
  const kit = {
    ...product,
    kind: "kit",
    commercialListing: { ...shop, category: "kits" },
    kitComponents: [
      {
        componentId: options[0].id,
        quantity: 1,
        component: { ...product, ...options[0] },
      },
    ],
  };
  const v = setup(editor(), {
    defaultValues: kit,
    onSubmit: async (d) => {
      submitted = d;
    },
  });
  field(v.tree, "Cantidad 1").props.onChange({ target: { value: "2" } });
  await find(v.rerender(), (n) => n.type === "form").props.onSubmit(event);
  assert.deepEqual(submitted.components, [
    { productId: options[0].id, quantity: 2 },
  ]);
  assert(!("components" in submitted.storefront));
  assert(!("initialStock" in submitted));
});
test("all product entry points use the central editor and the catalog is a read-only linked view", () => {
  for (const rel of [
    "page.tsx",
    "products/new/page.tsx",
    "products/[id]/page.tsx",
  ]) {
    const s = fs.readFileSync(
      "apps/web/src/app/dashboard/inventory/" + rel,
      "utf8",
    );
    assert(s.includes("ProductMasterForm"));
    assert(!s.includes("<ProductForm"));
    assert(!s.includes("currentQuantity ?? 0"));
  }
  const catalog = fs.readFileSync(
    "apps/web/src/app/dashboard/catalog/page.tsx",
    "utf8",
  );
  assert(catalog.includes("p.productId"));
  assert(!catalog.includes("api.put"));
  assert(!catalog.includes("api.post"));
  assert(!catalog.includes("CatalogEditor"));
});

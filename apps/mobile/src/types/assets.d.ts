// Static image imports resolved by Metro to an asset module id.
declare module "*.png" {
  const asset: number;
  export default asset;
}

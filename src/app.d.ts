declare global {
  namespace App {
    interface Locals {
      viewer: { email: string; accountId: string } | null;
    }
  }
}
export {};

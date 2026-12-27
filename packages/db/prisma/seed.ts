async function main() {
  console.log("No default seed data is created. Register through the web app or API.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

from ce_tools import count_rows, load_pluto_sample


def main() -> None:
    summary = count_rows()
    print(f"CSV: {summary.csv_path}")
    print(f"Rows: {summary.row_count}")
    print()
    print(load_pluto_sample(limit=5).head())


if __name__ == "__main__":
    main()

